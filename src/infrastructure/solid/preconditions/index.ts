export {
  deleteIfUnchanged,
  putIfAbsent,
  ResourceExistsError,
  versionOf,
  versionStateSince,
} from './preconditions-file/preconditions';
export type {
  ConditionalDeleteOutcome,
  PutIfAbsentOutcome,
  ResourceContent,
  ResourceVersion,
  VersionState,
} from './preconditions-file/preconditions';
