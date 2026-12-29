import { PermissionGate } from "./PermissionGate";

/**
 * Standard document validation bar (replaces `cmdval` / `cmddeval` / `cimgvalidat`).
 */
export function DocumentValidationBar({
  validated,
  busy = false,
  onValidate,
  onUnvalidate,
}: {
  validated: boolean;
  busy?: boolean;
  onValidate: () => void;
  onUnvalidate: () => void;
}) {
  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <span className={`badge ${validated ? "badge-ok" : "badge-warn"}`}>
        {validated ? "Validat" : "Nevalidat"}
      </span>
      {!validated ? (
        <PermissionGate perm="drval">
          <button className="btn btn-primary" disabled={busy} onClick={onValidate} style={{ padding: "3px 8px" }}>
            Validare
          </button>
        </PermissionGate>
      ) : (
        <PermissionGate perm="drdeval">
          <button className="btn" disabled={busy} onClick={onUnvalidate} style={{ padding: "3px 8px" }}>
            Devalidare
          </button>
        </PermissionGate>
      )}
    </div>
  );
}
