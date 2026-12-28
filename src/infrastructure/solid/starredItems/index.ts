export {
  starKey,
  getStarredDocumentUri,
  isStarredDocumentUri,
  canBeStarred,
  starsFromQuads,
  readStars,
  starItem,
  unstarItem,
  forgetStarsOfDeletedItem,
  StarredDocumentReadError,
  StarredDocumentNotPrivateError,
} from './starredItems-file/starredItems';
export type { StarRecord, StarItemArgs, UnstarItemArgs, ForgetStarsArgs } from './starredItems-file/starredItems';
