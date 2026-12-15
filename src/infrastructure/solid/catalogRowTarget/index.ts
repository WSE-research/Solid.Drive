export {
  checkItemRow,
  holdsOnlyTheFile,
  isRemovableRow,
  isTargetContainer,
  resolveCatalogRowTarget,
  rowBinaryUri,
  rowTargetProblemOfReason,
  ROW_TARGET_REASONS,
} from './catalogRowTarget-file/catalogRowTarget';
export { containerHoldsOnlyTheFile, removeCatalogRow } from './catalogRowTarget-file/catalogRowActions';
export type {
  ItemRowCheck,
  RowTarget,
  RowTargetContext,
  RowTargetProblem,
  RowTargetResult,
} from './catalogRowTarget-file/catalogRowTarget';
