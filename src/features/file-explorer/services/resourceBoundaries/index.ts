export {
  HOLDS_MORE_THAN_ONE_FILE,
  NOT_A_TRASH_ENTRY,
  TRASH_NOT_RECYCLE_BIN,
  RECYCLE_BIN_REFUSALS,
  RECYCLE_BIN_UNAVAILABLE,
  RESTORE_TARGET_PROBLEMS,
  ensureRecycleBin,
  findRestoreTargetProblem,
  holdsAtMostOneFile,
  isDirectChildOf,
  isRecycleBinListing,
  isSameResource,
  isTrashEntryContainer,
} from './resourceBoundaries-file/resourceBoundaries';
export type { RecycleBinCheck, RestoreTargetContext, RestoreTargetProblem } from './resourceBoundaries-file/resourceBoundaries';
