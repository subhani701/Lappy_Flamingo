// Standalone build target. Exposes the monitor on `window` so the CDP runner
// can inject this file into the page and call the SAME filler the extension
// uses — making dry-run (§4.1 step 4) exercise the real operator code path,
// not a look-alike.

import {
  fillForm,
  submitRecipe,
  checkSuccess,
  probeRecipe,
  readBack,
  resolve,
  rectOf,
  optionRect,
  clickOption,
  pickFirstOption,
  clearControl,
  controlPoint,
  submitPoint,
  readControl,
  focusedInScope,
  selectOptionPoint,
  selectAnyOptionPoint,
  readSelectedOption,
  focusControl,
  syntheticClickAt,
  syntheticType,
  syntheticKey,
  setNativeMultiSelect,
  fillOtpGroup,
  readOtpGroup,
  countRowContainers,
} from './monitor.js';

declare global {
  interface Window {
    __voltusMonitor?: {
      fillForm: typeof fillForm;
      submitRecipe: typeof submitRecipe;
      checkSuccess: typeof checkSuccess;
      probeRecipe: typeof probeRecipe;
      readBack: typeof readBack;
      resolve: typeof resolve;
      rectOf: typeof rectOf;
      optionRect: typeof optionRect;
      clickOption: typeof clickOption;
      pickFirstOption: typeof pickFirstOption;
      clearControl: typeof clearControl;
      controlPoint: typeof controlPoint;
      submitPoint: typeof submitPoint;
      readControl: typeof readControl;
      focusedInScope: typeof focusedInScope;
      selectOptionPoint: typeof selectOptionPoint;
      selectAnyOptionPoint: typeof selectAnyOptionPoint;
      readSelectedOption: typeof readSelectedOption;
      focusControl: typeof focusControl;
      syntheticClickAt: typeof syntheticClickAt;
      syntheticType: typeof syntheticType;
      syntheticKey: typeof syntheticKey;
      setNativeMultiSelect: typeof setNativeMultiSelect;
      fillOtpGroup: typeof fillOtpGroup;
      readOtpGroup: typeof readOtpGroup;
      countRowContainers: typeof countRowContainers;
    };
  }
}

window.__voltusMonitor = {
  fillForm,
  submitRecipe,
  checkSuccess,
  probeRecipe,
  readBack,
  resolve,
  rectOf,
  optionRect,
  clickOption,
  pickFirstOption,
  clearControl,
  controlPoint,
  submitPoint,
  readControl,
  focusedInScope,
  selectOptionPoint,
  selectAnyOptionPoint,
  readSelectedOption,
  focusControl,
  syntheticClickAt,
  syntheticType,
  syntheticKey,
  setNativeMultiSelect,
  fillOtpGroup,
  readOtpGroup,
  countRowContainers,
};
