"use client";

export default function Chip({
  active,
  onClick,
  children,
  small,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  small?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex-none whitespace-nowrap rounded-full border font-medium transition ${
        small ? "px-3 py-1 text-[13px]" : "px-3.5 py-1.5 text-sm"
      } ${
        active
          ? "border-emerald bg-emerald/15 text-emerald"
          : "border-line text-muted hover:border-muted hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}
