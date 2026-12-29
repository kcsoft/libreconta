export function EditIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

export function DeleteIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <line x1="10" y1="11" x2="10" y2="17" />
      <line x1="14" y1="11" x2="14" y2="17" />
    </svg>
  );
}

export function EditIconButton({
  onClick,
  title = "Editează",
}: {
  onClick: () => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      className="btn"
      style={{
        padding: "4px 6px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
      }}
      onClick={onClick}
      title={title}
      aria-label={title}
    >
      <EditIcon />
    </button>
  );
}

export function DeleteIconButton({
  onClick,
  title = "Șterge",
}: {
  onClick: () => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      className="btn"
      style={{
        padding: "4px 6px",
        color: "var(--danger)",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
      }}
      onClick={onClick}
      title={title}
      aria-label={title}
    >
      <DeleteIcon />
    </button>
  );
}
