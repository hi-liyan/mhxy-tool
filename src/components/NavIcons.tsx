import type { ReactNode } from "react";

type IconProps = {
  className?: string;
};

function SvgIcon({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <svg
      className={className}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function NavIcon({ name, className }: { name: string } & IconProps) {
  switch (name) {
    case "session":
      return (
        <SvgIcon className={className}>
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <path d="M3 10h18M8 2v4M16 2v4" />
          <path d="M8 14.5l2.2 2.2 5.3-4.2" />
        </SvgIcon>
      );
    case "history":
      return (
        <SvgIcon className={className}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3.2 2" />
        </SvgIcon>
      );
    case "analysis":
      return (
        <SvgIcon className={className}>
          <path d="M4 19h16" />
          <path d="M7 16v-5M12 16V7M17 16v-8" />
        </SvgIcon>
      );
    case "characters":
      return (
        <SvgIcon className={className}>
          <circle cx="12" cy="8.2" r="3.6" />
          <path d="M5.2 19.5a6.8 6.8 0 0 1 13.6 0" />
        </SvgIcon>
      );
    case "pets":
      return (
        <SvgIcon className={className}>
          <circle cx="7" cy="9" r="1.8" />
          <circle cx="12" cy="6.5" r="1.8" />
          <circle cx="17" cy="9" r="1.8" />
          <path d="M8.5 14.2c1-1.8 6-1.8 7 0 1.3 2.4-.2 5.3-3.5 5.3s-4.8-2.9-3.5-5.3z" />
        </SvgIcon>
      );
    case "items":
      return (
        <SvgIcon className={className}>
          <path d="M12 3l8 4.4v9.2L12 21l-8-4.4V7.4L12 3z" />
          <path d="M4 7.4L12 12l8-4.6M12 12v9" />
        </SvgIcon>
      );
    case "tools":
      return (
        <SvgIcon className={className}>
          <rect x="3" y="7" width="18" height="13" rx="2" />
          <path d="M8 7V5.5A1.5 1.5 0 0 1 9.5 4h5A1.5 1.5 0 0 1 16 5.5V7" />
          <path d="M3 12.5h18" />
        </SvgIcon>
      );
    case "notes":
      return (
        <SvgIcon className={className}>
          <path d="M6 3h9l4 4v14H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
          <path d="M14 3v5h5M8.5 13h7M8.5 16.5h4.5" />
        </SvgIcon>
      );
    case "ai":
      return (
        <SvgIcon className={className}>
          <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" />
          <path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z" />
        </SvgIcon>
      );
    case "settings":
      return (
        <SvgIcon className={className}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a1.9 1.9 0 0 1-2.7 2.7l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a1.9 1.9 0 0 1-3.8 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a1.9 1.9 0 0 1-2.7-2.7l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a1.9 1.9 0 0 1 0-3.8h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a1.9 1.9 0 0 1 2.7-2.7l.1.1a1.6 1.6 0 0 0 1.8.3 1.6 1.6 0 0 0 1-1.5V3a1.9 1.9 0 0 1 3.8 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a1.9 1.9 0 0 1 2.7 2.7l-.1.1a1.6 1.6 0 0 0-.3 1.8 1.6 1.6 0 0 0 1.5 1H21a1.9 1.9 0 0 1 0 3.8h-.1a1.6 1.6 0 0 0-1.5 1z" />
        </SvgIcon>
      );
    default:
      return null;
  }
}

export function ToolGlyph({ toolKey, className }: { toolKey: string } & IconProps) {
  switch (toolKey) {
    case "cixin":
      return (
        <SvgIcon className={className}>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="M4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16" />
        </SvgIcon>
      );
    case "damage":
    case "characterXiulian":
    case "petXiulian":
    case "gangSkill":
      return (
        <SvgIcon className={className}>
          <rect x="5" y="3" width="14" height="18" rx="2.5" />
          <path d="M8.5 7.5h7M8.5 12h2M13.5 12h2M8.5 16h2M13.5 16h2" />
        </SvgIcon>
      );
    case "weaponCompare":
      return (
        <SvgIcon className={className}>
          <path d="M14.5 4.5l5 5-9.8 9.8-5.2.2.2-5.2 9.8-9.8z" />
          <path d="M12.2 6.8l5 5" />
        </SvgIcon>
      );
    case "sectRush":
      return (
        <SvgIcon className={className}>
          <path d="M4 9.5L12 4l8 5.5" />
          <path d="M6 10v8M12 10v8M18 10v8M3.5 19.5h17" />
        </SvgIcon>
      );
    case "zhuagui":
      return (
        <SvgIcon className={className}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 3.5v4M12 16.5v4M3.5 12h4M16.5 12h4" />
          <circle cx="12" cy="12" r="2.2" />
        </SvgIcon>
      );
    default:
      return (
        <SvgIcon className={className}>
          <path d="M5 19L19 5M14 5h5v5" />
        </SvgIcon>
      );
  }
}
