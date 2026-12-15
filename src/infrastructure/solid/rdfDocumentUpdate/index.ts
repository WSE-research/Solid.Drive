export {
  updateRdfDocument,
  isPatchUnsupported,
  DEFAULT_MAX_UPDATE_ATTEMPTS,
  RDF_DOCUMENT_ACCEPT,
  RdfDocumentReadError,
  NoWritePreconditionError,
  RdfDocumentKeptChangingError,
} from './rdfDocumentUpdate-file/rdfDocumentUpdate';
export type { RdfDocumentMutation, UpdateRdfDocumentOptions, ParsedRdfDocument } from './rdfDocumentUpdate-file/rdfDocumentUpdate';
