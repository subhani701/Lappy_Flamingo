// Fake CALOGI portal — Layer 2 of the sandboxing strategy (design doc §7.2).
//
// CALOGI is dnata's real air cargo platform for Dubai (DXB / DWC). It gives us
// no test mode, so we build our own imitation and practise against that.
//
// The fields below are the standard IATA air waybill fields — shipper,
// consignee, airports, pieces, gross and chargeable weight, nature of goods,
// declared value. They are REAL air waybill fields, but they are NOT verified
// against CALOGI's actual form. Only the design-time agent (§4), looking at the
// real logged-in page, can tell us the true labels and layout.
//
// Everything this page claims must match portals/calogi/recipe.json.

import express from 'express';

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.urlencoded({ extended: false }));

// The recipe expects ^[A-Z]{3}-\d{6,}$ — three capitals, a dash, 6+ digits.
function makeConfirmationNumber() {
  const digits = String(Math.floor(Math.random() * 100_000_000)).padStart(8, '0');
  return `CAL-${digits}`;
}

const AIRPORTS = [
  ['', '— select —'],
  ['DXB', 'DXB — Dubai International'],
  ['DWC', 'DWC — Al Maktoum International'],
  ['AUH', 'AUH — Abu Dhabi'],
  ['SHJ', 'SHJ — Sharjah'],
  ['HYD', 'HYD — Hyderabad'],
  ['BOM', 'BOM — Mumbai'],
  ['DEL', 'DEL — Delhi'],
  ['MAA', 'MAA — Chennai'],
];

function airportOptions() {
  return AIRPORTS.map(([code, label]) => `<option value="${code}">${label}</option>`).join('\n          ');
}

const STYLE = `
  body { font: 15px/1.5 system-ui, sans-serif; margin: 0; background: #f4f5f7; color: #1a1a1a; }
  header { background: #0b2d5b; color: white; padding: 16px 32px; }
  header h1 { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: 1px; }
  header p { margin: 2px 0 0; font-size: 13px; opacity: .75; }
  main { max-width: 760px; margin: 24px auto; background: white; padding: 28px 32px;
         border: 1px solid #dcdfe4; border-radius: 6px; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .6px;
       color: #5a6472; margin: 26px 0 12px; border-bottom: 1px solid #eceef1; padding-bottom: 6px; }
  h2:first-of-type { margin-top: 0; }
  .row { display: grid; grid-template-columns: 230px 1fr; gap: 12px; align-items: center; margin-bottom: 10px; }
  label { font-size: 14px; color: #333; }
  input[type=text], input[type=number], select {
    padding: 7px 9px; border: 1px solid #c3c8d0; border-radius: 4px;
    font-size: 14px; width: 100%; box-sizing: border-box; }
  button { margin-top: 22px; background: #0b2d5b; color: white; border: 0;
           padding: 11px 26px; border-radius: 4px; font-size: 15px; cursor: pointer; }
  .confirmation-panel { border: 2px solid #1a7f4b; background: #eef9f2;
                        padding: 20px 24px; border-radius: 6px; }
  .confirmation-panel h2 { color: #1a7f4b; border: 0; margin: 0 0 8px;
                           font-size: 20px; text-transform: none; letter-spacing: 0; }
  .conf-number { font-size: 26px; font-weight: 700; letter-spacing: 1px;
                 font-family: ui-monospace, monospace; }
  dl { display: grid; grid-template-columns: 230px 1fr; gap: 6px 12px; margin-top: 22px; font-size: 14px; }
  dt { color: #5a6472; }
  dd { margin: 0; font-weight: 500; }
`;

// Fault injection (§7.2) — query-flag switches that mutate the form so we can
// prove the fallback chain fires, the healer fires, and a broken submit locator
// HALTS rather than heals. All harmless (offline mock).
//   ?fault=rename-mawb    → the MAWB label changes; primary getByLabel misses,
//                           the #mawb / input[name='awb'] fallback must resolve.
//   ?fault=drop-field     → a required field is removed entirely.
//   ?fault=move-submit    → the Book button is renamed; the submit locator misses.
//   ?fault=error-on-submit→ POST returns an error page, not a confirmation.
function bookingFormPage(fault = '') {
  const mawbLabel = fault === 'rename-mawb' ? 'MAWB No.' : 'Master Air Waybill';
  const submitText = fault === 'move-submit' ? 'Submit Booking' : 'Book';
  const flightRow =
    fault === 'drop-field'
      ? '<!-- flight-number dropped (fault=drop-field) -->'
      : `<div class="row">
          <label for="flight-number">Flight Number</label>
          <input id="flight-number" name="flightNumber" type="text">
        </div>`;
  const action = fault ? `/booking/air?fault=${fault}` : '/booking/air';
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>CALOGI — Air Booking</title>
    <style>${STYLE}</style>
  </head>
  <body>
    <header>
      <h1>CALOGI</h1>
      <p>dnata Cargo &middot; Air Waybill Booking</p>
    </header>

    <main>
      <form id="air-booking" method="POST" action="${action}">

        <h2>Air Waybill</h2>

        <div class="row">
          <label for="mawb">${mawbLabel}</label>
          <input id="mawb" name="awb" type="text">
        </div>

        ${flightRow}

        <h2>Parties</h2>

        <div class="row">
          <label for="shipper-name">Shipper Name</label>
          <input id="shipper-name" name="shipperName" type="text">
        </div>

        <div class="row">
          <label for="consignee-name">Consignee Name</label>
          <input id="consignee-name" name="consigneeName" type="text">
        </div>

        <h2>Routing</h2>

        <div class="row">
          <label for="origin">Airport of Departure</label>
          <select id="origin" name="origin">
          ${airportOptions()}
          </select>
        </div>

        <div class="row">
          <label for="destination">Airport of Destination</label>
          <select id="destination" name="destination">
          ${airportOptions()}
          </select>
        </div>

        <h2>Cargo</h2>

        <div class="row">
          <label for="pieces">Number of Pieces</label>
          <input id="pieces" name="pieces" type="number">
        </div>

        <div class="row">
          <label for="gross-weight">Gross Weight (kg)</label>
          <input id="gross-weight" name="grossWeight" type="number">
        </div>

        <div class="row">
          <label for="chargeable-weight">Chargeable Weight (kg)</label>
          <input id="chargeable-weight" name="chargeableWeight" type="number">
        </div>

        <div class="row">
          <label for="nature-of-goods">Nature and Quantity of Goods</label>
          <input id="nature-of-goods" name="natureOfGoods" type="text">
        </div>

        <div class="row">
          <label for="declared-value">Declared Value for Carriage</label>
          <input id="declared-value" name="declaredValue" type="text">
        </div>

        <div class="row">
          <label for="dangerous-goods">Dangerous Goods</label>
          <input id="dangerous-goods" name="dangerousGoods" type="checkbox">
        </div>

        <div class="row">
          <label for="commodity">Commodity</label>
          <div style="position:relative">
            <input id="commodity" type="text" autocomplete="off" placeholder="Search commodity…">
            <input id="commodity-value" name="commodity" type="hidden">
            <div id="commodity-list" role="listbox"
                 style="position:absolute;z-index:50;background:white;border:1px solid #c3c8d0;border-radius:4px;width:100%;display:none;max-height:180px;overflow:auto"></div>
          </div>
        </div>

        <button type="submit">${submitText}</button>
      </form>
    </main>

    <!-- Server-backed autocomplete that only responds to TRUSTED input, exactly
         like the real Voltus comboboxes. A synthetic .value= + dispatched event
         has isTrusted:false and renders nothing, so the DOM/native tiers can't
         fill it; only trusted CDP keystrokes do. This is the offline fixture for
         the CDP input tier (§3b). -->
    <script>
      (function () {
        var input = document.getElementById('commodity');
        var hidden = document.getElementById('commodity-value');
        var list = document.getElementById('commodity-list');
        function close() { list.style.display = 'none'; list.innerHTML = ''; }
        input.addEventListener('input', function (e) {
          if (!e.isTrusted) return;          // TRUSTED-INPUT GATE
          hidden.value = '';                 // typing invalidates a prior selection
          var q = input.value.trim();
          if (!q) { close(); return; }
          fetch('/api/commodities?q=' + encodeURIComponent(q))
            .then(function (r) { return r.json(); })
            .then(function (opts) {
              list.innerHTML = '';
              opts.forEach(function (name) {
                var o = document.createElement('div');
                o.setAttribute('role', 'option');
                o.textContent = name;
                o.style.padding = '7px 9px';
                o.style.cursor = 'pointer';
                o.addEventListener('mousedown', function (ev) {
                  ev.preventDefault();
                  input.value = name; hidden.value = name; close();
                });
                list.appendChild(o);
              });
              list.style.display = opts.length ? 'block' : 'none';
            });
        });
        input.addEventListener('blur', function () { setTimeout(close, 150); });
      })();
    </script>
  </body>
</html>`;
}

function confirmationPage(confirmationNumber, form) {
  const row = (label, value) => `<dt>${label}</dt><dd>${value || '&mdash;'}</dd>`;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>CALOGI — Booking Confirmed</title>
    <style>${STYLE}</style>
  </head>
  <body>
    <header>
      <h1>CALOGI</h1>
      <p>dnata Cargo &middot; Air Waybill Booking</p>
    </header>

    <main>
      <div class="confirmation-panel">
        <h2>Booking confirmed</h2>
        <div class="conf-number">${confirmationNumber}</div>
      </div>

      <dl>
        ${row('Master Air Waybill', form.awb)}
        ${row('Flight Number', form.flightNumber)}
        ${row('Shipper Name', form.shipperName)}
        ${row('Consignee Name', form.consigneeName)}
        ${row('Airport of Departure', form.origin)}
        ${row('Airport of Destination', form.destination)}
        ${row('Number of Pieces', form.pieces)}
        ${row('Gross Weight (kg)', form.grossWeight)}
        ${row('Chargeable Weight (kg)', form.chargeableWeight)}
        ${row('Nature and Quantity of Goods', form.natureOfGoods)}
        ${row('Declared Value for Carriage', form.declaredValue)}
        ${row('Dangerous Goods', form.dangerousGoods ? 'Yes' : 'No')}
        ${row('Commodity', form.commodity)}
      </dl>
    </main>
  </body>
</html>`;
}

// A server-backed commodity list — the autocomplete fetches from here as you
// type, so options render only after a (trusted) keystroke round-trip.
const COMMODITIES = [
  'General Cargo', 'Perishables', 'Pharmaceuticals', 'Live Animals', 'Dangerous Goods',
  'Electronics', 'Textiles', 'Machinery Parts', 'Automotive Parts', 'Fresh Flowers',
];

app.get('/api/commodities', (req, res) => {
  const q = String(req.query.q || '').toLowerCase();
  res.json(COMMODITIES.filter((c) => c.toLowerCase().includes(q)).slice(0, 8));
});

// Booking rejected with an error (fault=error-on-submit). The error lives in the
// SAME region the recipe reads (.confirmation-panel) and carries the recipe's
// errorMarkers — so §5.2 detection classifies it FAILED, not confirmed. This is
// the "silent acceptance-with-error" case (§10.2).
function errorPage() {
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>CALOGI — Booking Failed</title>
    <style>${STYLE}
      .confirmation-panel { border-color: #b42318; background: #fdecea; }
      .confirmation-panel h2 { color: #b42318; }
    </style>
  </head>
  <body>
    <header><h1>CALOGI</h1><p>dnata Cargo &middot; Air Waybill Booking</p></header>
    <main>
      <div class="confirmation-panel" role="alert">
        <h2>Booking failed</h2>
        <p>Please correct the errors below and resubmit.</p>
      </div>
    </main>
  </body>
</html>`;
}

app.get('/booking/air', (req, res) => {
  res.send(bookingFormPage(String(req.query.fault || '')));
});

app.post('/booking/air', (req, res) => {
  if (String(req.query.fault) === 'error-on-submit') {
    console.log('[mock] booking REJECTED (fault=error-on-submit)');
    res.send(errorPage());
    return;
  }
  const confirmationNumber = makeConfirmationNumber();
  console.log(`[mock] booking accepted — awb=${req.body.awb} confirmation=${confirmationNumber}`);
  res.send(confirmationPage(confirmationNumber, req.body));
});

app.listen(PORT, () => {
  console.log(`Fake CALOGI portal running at http://localhost:${PORT}/booking/air`);
});
