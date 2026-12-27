import { Link, useLocation } from 'react-router-dom';
import { Compass, MoonStar, SlidersHorizontal, SunMedium, Tv } from 'lucide-react';
import { ThemeMode } from '../hooks/useTheme';

interface NavbarProps {
  theme: ThemeMode;
  toggleTheme: () => void;
  minimal?: boolean;
}

function BrandLogo() {
  return (
    <svg
      width="38"
      height="38"
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-hidden="true"
    >
      <rect width="40" height="40" rx="12" fill="#1c2030" />
      <rect x="1" y="1" width="38" height="38" rx="11" stroke="#FF69AF" strokeOpacity="0.55" strokeWidth="1.5" />
      <path
        d="M8 23.5H13.5L17 13L21.5 27.5L25.5 18.5L28 23.5H32"
        stroke="#FF69AF"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="23.5" r="2.2" fill="#8DABCF" />
      <circle cx="8" cy="23.5" r="2.2" fill="#F8E9D9" />
    </svg>
  );
}

export function Navbar({ theme, toggleTheme, minimal = false }: NavbarProps) {
  const location = useLocation();

  const navLinkClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-sm font-semibold transition-all ${
      active
        ? 'bg-[#FF69AF] text-[#1c2030] shadow-sm'
        : 'text-[#1c2030]/75 dark:text-[#F8E9D9]/75 hover:bg-[#8DABCF]/15 hover:text-[#1c2030] dark:hover:text-[#F8E9D9]'
    }`;

  return (
    <header className="sticky top-0 z-40 border-b border-[#8DABCF]/20 bg-[#FFFFFF]/80 dark:bg-[#1c2030]/85 backdrop-blur-xl">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
        <Link to="/" className="flex items-center gap-3 group">
          <BrandLogo />
          <div className="leading-tight">
            <div className="font-display text-base sm:text-lg font-bold tracking-tight text-[#1c2030] dark:text-[#F8E9D9]">
              GenZ <span className="text-[#FF69AF]">×</span> Romeo &amp; Juliet
            </div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8DABCF]">
              Margazhi Technicals · IIT Madras
            </div>
          </div>
        </Link>

        <div className="flex items-center gap-2 sm:gap-3">
          {!minimal && (
            <nav className="flex items-center gap-1 rounded-2xl border border-[#8DABCF]/20 bg-[#F8E9D9]/50 dark:bg-[#252a3f]/70 p-1">
              <Link to="/" className={navLinkClass(location.pathname === '/' || location.pathname === '/play')}>
                <Compass className="h-4 w-4" />
                <span className="hidden sm:inline">Join</span>
              </Link>
              <Link
                to="/display"
                className={navLinkClass(location.pathname.startsWith('/display'))}
              >
                <Tv className="h-4 w-4" />
                <span className="hidden sm:inline">Display</span>
              </Link>
              <Link
                to="/admin"
                className={navLinkClass(location.pathname.startsWith('/admin'))}
              >
                <SlidersHorizontal className="h-4 w-4" />
                <span className="hidden sm:inline">Admin</span>
              </Link>
            </nav>
          )}

          <button
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#8DABCF]/30 bg-[#F8E9D9]/60 dark:bg-[#252a3f] text-[#1c2030] dark:text-[#F8E9D9] hover:border-[#FF69AF] transition-colors cursor-pointer"
          >
            {theme === 'dark' ? (
              <SunMedium className="h-4 w-4 text-[#F8E9D9]" />
            ) : (
              <MoonStar className="h-4 w-4 text-[#1c2030]" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
