const PATHS = {
  overview: 'M3 3h6v6H3zM11 3h6v4h-6zM11 9h6v8h-6zM3 11h6v6H3z',
  map: 'M2 5l5-2 6 2 5-2v12l-5 2-6-2-5 2zM7 3v12M13 5v12',
  reports: 'M4 18V3M4 3h10l-2 3.5L14 10H4',
  issues: 'M10 2l8 14H2zM10 8v4M10 14.5v.5',
  actions: 'M3 5h14v12H3zM3 9h14M7 3v4M13 3v4',
  priorities: 'M4 15h3V9H4zM8.5 15h3V5h-3zM13 15h3v-4h-3zM3 17.5h14',
  survey: 'M8.5 3a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM12.5 12.5L17 17M6 8.5h5M8.5 6v5',
  heat: 'M10 6.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M4.3 15.7l1.4-1.4M14.3 5.7l1.4-1.4',
  home: 'M3 9l7-6 7 6v8H3zM8 17v-5h4v5',
  users:
    'M7 9a3 3 0 100-6 3 3 0 000 6zM2 17c0-3 2.2-5 5-5s5 2 5 5M13.5 9a2.5 2.5 0 100-5M14 12c2.2.3 4 2.1 4 5',
  audit: 'M5 2h7l4 4v12H5zM12 2v4h4M8 10h5M8 13h5',
  ops: 'M10 6.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM10 2v2.5M10 15.5V18M2 10h2.5M15.5 10H18M4.3 4.3l1.8 1.8M13.9 13.9l1.8 1.8M4.3 15.7l1.8-1.8M13.9 6.1l1.8-1.8',
  policies: 'M3 5h6M13 5h4M9 3v4M3 10h2M9 10h8M5 8v4M3 15h9M16 15h1M12 13v4',
} as const;

export type NavIconName = keyof typeof PATHS;

export function NavIcon({ name }: { name: NavIconName }) {
  return (
    <svg
      className="nav-icon"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
