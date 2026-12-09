/**
 * Stand-in for a request card that failed to render.
 *
 * @packageDocumentation
 */

import type { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import type { AccessRequest } from "@/infrastructure/inbox/inboxAccess";

/**
 * Props for {@link UnreadableRequestCard}.
 *
 * @public
 */
export interface UnreadableRequestCardProps {
  request: AccessRequest;
  busy: boolean;
  onDeny: (request: AccessRequest) => void | Promise<void>;
}

/**
 * Shown by the error boundary around a `RequestCard`. Renders nothing of
 * the request, so nothing in it can fail again, and keeps Deny so the
 * message can still be removed from the inbox.
 *
 * @public
 */
export const UnreadableRequestCard: FunctionComponent<UnreadableRequestCardProps> = ({
  request,
  busy,
  onDeny,
}) => {
  const [translate] = useTranslation();
  const handleDeny = () => onDeny(request);

  return (
    <request-card
      data-testid="request-card"
      data-unreadable="true"
      data-busy={busy ? "true" : undefined}
    >
      <request-card-body>
        <p className="odl-request-card__invalid" role="note">
          {translate("requestsPanel.unreadableRequest", "This request could not be displayed.")}
        </p>
      </request-card-body>
      <request-card-actions>
        <button
          type="button"
          className="odl-request-card__action odl-request-card__action--deny"
          onClick={handleDeny}
          disabled={busy}
        >
          {translate("requestsPanel.deny", "Deny")}
        </button>
      </request-card-actions>
    </request-card>
  );
};
