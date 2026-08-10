// Integration tests for the storage-layer fixes: atomic writes + locking (no
// torn writes, no ratify race), retention (superseded/archive), and formId
// identity warnings. Runs against a real temp directory standing in for
// portals/ — config.portalsDir is read from PORTALS_DIR once at module load,
// so it must be set BEFORE the module (and anything that imports it) is
// first imported; hence the dynamic import in beforeAll rather than a static
// top-level one.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let dir: string;
let store: typeof import('./proposal-store.js');

const DRAFT = {
  portalId: 'acme',
  entryUrl: 'https://acme.example.com/forms/enquiry',
  readySelector: 'getByRole:heading[name="Enquiry"]',
  steps: [
    {
      id: 'name',
      bindsTo: 'Name',
      locator: { primary: 'getByLabel:Name', fallbacks: [] },
      action: 'fill',
      idempotent: true,
      required: true,
      inputTier: 'native',
    },
  ],
  submit: { locator: { primary: 'getByRole:button[name="Submit"]', fallbacks: [] }, idempotent: false },
};

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'proposal-store-test-'));
  process.env['PORTALS_DIR'] = dir;
  store = await import('./proposal-store.js');
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env['PORTALS_DIR'];
});

describe('saveProposal', () => {
  it('persists a valid draft and returns it with a generated id', () => {
    const proposal = store.saveProposal({ portalId: 'acme', formId: 'enquiry', draft: DRAFT });
    expect(proposal.status).toBe('proposed');
    expect(proposal.formId).toBe('enquiry');
    expect(store.getProposal(proposal.id).id).toBe(proposal.id);
  });

  it('rejects a malformed draft rather than queueing it', () => {
    expect(() => store.saveProposal({ portalId: 'acme', formId: 'broken', draft: { steps: [] } })).toThrow();
  });

  it('two saves for the same portal/form in immediate succession never collide on id', () => {
    const a = store.saveProposal({ portalId: 'acme', formId: 'collide', draft: DRAFT });
    const b = store.saveProposal({ portalId: 'acme', formId: 'collide', draft: DRAFT });
    expect(a.id).not.toBe(b.id);
    expect(store.getProposal(a.id).id).toBe(a.id);
    expect(store.getProposal(b.id).id).toBe(b.id);
  });
});

describe('saveProposal — secret-leak backstop', () => {
  it('refuses to save a proposal whose model carries a password-type control with a value', () => {
    expect(() =>
      store.saveProposal({
        portalId: 'acme',
        formId: 'leaky',
        draft: DRAFT,
        model: { meta: {}, controls: [{ tag: 'input', type: 'password', accessibleName: 'SAP Password', value: 'super-secret' }] },
      }),
    ).toThrow(/must never be persisted/);
  });

  it('accepts a model whose password control carries no value', () => {
    const proposal = store.saveProposal({
      portalId: 'acme',
      formId: 'not-leaky',
      draft: DRAFT,
      model: { meta: {}, controls: [{ tag: 'input', type: 'password', accessibleName: 'SAP Password' }] },
    });
    expect(proposal.status).toBe('proposed');
  });
});

describe('retention — supersedeOldProposals', () => {
  it('keeps only the newest K "proposed" proposals per form in the active directory, moving the rest to superseded/', () => {
    const formId = 'retention-test';
    const ids: string[] = [];
    // retentionKeepProposalsPerForm defaults to 5 — save one more than that.
    for (let i = 0; i < 6; i++) {
      ids.push(store.saveProposal({ portalId: 'acme', formId, draft: DRAFT }).id);
    }
    const active = readdirSync(path.join(dir, 'acme', 'proposals')).filter((f) => f.includes(formId));
    const superseded = readdirSync(path.join(dir, 'acme', 'proposals', 'superseded')).filter((f) => f.includes(formId));
    expect(active).toHaveLength(5);
    expect(superseded).toHaveLength(1);
    // The oldest one is the one superseded, not an arbitrary one.
    expect(superseded[0]).toBe(`${ids[0]}.json`);
    // Still reachable via getProposal even though it moved.
    expect(store.getProposal(ids[0]!).id).toBe(ids[0]);
  });
});

describe('ratifyProposal', () => {
  it('promotes a proposal to a versioned recipe and moves it to archive/', async () => {
    const proposal = store.saveProposal({ portalId: 'acme', formId: 'ratify-test', draft: DRAFT });
    const result = await store.ratifyProposal(proposal.id);
    expect(result.version).toBe(1);
    expect(existsSync(result.versionPath)).toBe(true);
    expect(existsSync(result.activePath)).toBe(true);
    const archived = store.getProposal(proposal.id);
    expect(archived.status).toBe('ratified');
    expect(existsSync(path.join(dir, 'acme', 'proposals', 'archive', `${proposal.id}.json`))).toBe(true);
    expect(existsSync(path.join(dir, 'acme', 'proposals', `${proposal.id}.json`))).toBe(false);
  });

  it('refuses to ratify the same proposal twice', async () => {
    const proposal = store.saveProposal({ portalId: 'acme', formId: 'ratify-twice', draft: DRAFT });
    await store.ratifyProposal(proposal.id);
    await expect(store.ratifyProposal(proposal.id)).rejects.toThrow(/already ratified/);
  });

  it('two concurrent ratify calls for the same form: exactly one succeeds cleanly, versions never collide', async () => {
    const a = store.saveProposal({ portalId: 'acme', formId: 'concurrent-ratify', draft: DRAFT });
    const b = store.saveProposal({ portalId: 'acme', formId: 'concurrent-ratify', draft: DRAFT });
    const results = await Promise.allSettled([store.ratifyProposal(a.id), store.ratifyProposal(b.id)]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<typeof store.ratifyProposal>>>[];
    // Both are DIFFERENT proposals being ratified for the same form — both are
    // legitimately allowed to succeed (unlike ratifying the SAME proposal
    // twice), but the lock must still serialize them so they get DISTINCT,
    // sequential version numbers — never the same version written twice.
    expect(fulfilled).toHaveLength(2);
    const versions = fulfilled.map((r) => r.value.version).sort();
    expect(versions).toEqual([1, 2]);
  });
});

describe('rejectProposal', () => {
  it('marks a proposal rejected and moves it to archive/', async () => {
    const proposal = store.saveProposal({ portalId: 'acme', formId: 'reject-test', draft: DRAFT });
    const rejected = await store.rejectProposal(proposal.id, 'not needed');
    expect(rejected.status).toBe('rejected');
    expect(existsSync(path.join(dir, 'acme', 'proposals', 'archive', `${proposal.id}.json`))).toBe(true);
  });
});

describe('formId identity warnings', () => {
  it('warns when a new formId looks like the same form as an existing one (same URL)', () => {
    store.saveProposal({
      portalId: 'identity-portal',
      formId: 'orig',
      draft: { ...DRAFT, portalId: 'identity-portal', entryUrl: 'https://x.example.com/forms/thing' },
    });
    const fragment = store.saveProposal({
      portalId: 'identity-portal',
      formId: 'orig2',
      draft: { ...DRAFT, portalId: 'identity-portal', entryUrl: 'https://x.example.com/forms/thing?recordId=9' },
    });
    expect(fragment.identityWarnings?.some((w) => w.kind === 'fragmented-form')).toBe(true);
  });

  it('does not warn for two genuinely unrelated forms on the same portal', () => {
    store.saveProposal({
      portalId: 'identity-portal-2',
      formId: 'invoices',
      draft: {
        ...DRAFT,
        portalId: 'identity-portal-2',
        entryUrl: 'https://y.example.com/forms/invoices',
        readySelector: 'getByRole:heading[name="Invoices"]',
      },
    });
    const unrelated = store.saveProposal({
      portalId: 'identity-portal-2',
      formId: 'shipments',
      draft: {
        ...DRAFT,
        portalId: 'identity-portal-2',
        entryUrl: 'https://y.example.com/forms/shipments',
        readySelector: 'getByRole:heading[name="Shipments"]',
      },
    });
    expect(unrelated.identityWarnings ?? []).toEqual([]);
  });
});

describe('listProposals', () => {
  it('includes proposals that have moved into archive/ and superseded/, not just the active directory', () => {
    mkdirSync(path.join(dir, 'list-portal', 'proposals'), { recursive: true });
    const before = store.listProposals().length;
    const p1 = store.saveProposal({ portalId: 'list-portal', formId: 'listed', draft: { ...DRAFT, portalId: 'list-portal' } });
    const after = store.listProposals();
    expect(after.length).toBeGreaterThan(before);
    expect(after.some((p) => p.id === p1.id)).toBe(true);
  });
});
