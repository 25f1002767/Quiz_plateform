import { Link, useLocation } from 'react-router-dom';
import { Monitor, Moon, Shield, Sun, Users } from 'lucide-react';
import { ThemeMode } from '../hooks/useTheme';

interface NavbarProps {
  theme: ThemeMode;
  toggleTheme: () => void;
  minimal?: boolean;
}

export function Navbar({ theme, toggleTheme, minimal = false }: NavbarProps) {
  const location = useLocation();

  const navLinkClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
      active
        ? 'bg-[#FF69AF] text-[#1c2030] font-semibold'
        : 'text-[#1c2030]/80 dark:text-[#F8E9D9]/80 hover:bg-[#8DABCF]/20'
    }`;

  return (
    <header className="sticky top-0 z-40 border-b border-[#8DABCF]/25 bg-[#FFFFFF]/85 dark:bg-[#1c2030]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
        <Link to="/" className="flex items-center gap-3 group">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1c2030] dark:bg-[#F8E9D9] text-[#FF69AF] dark:text-[#1c2030] font-display font-bold text-lg shadow-sm ring-2 ring-[#FF69AF]/60">
            M'27
          </div>
          <div className="leading-tight">
            <div className="font-display text-sm sm:text-base font-bold tracking-tight text-[#1c2030] dark:text-[#F8E9D9]">
              GenZ <span className="text-[#FF69AF]">–</span> Romeo &amp; Juliet
            </div>
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#8DABCF]">
              Margazhi Technicals · IIT Madras
            </div>
          </div>
        </Link>

        <div className="flex items-center gap-2 sm:gap-3">
          {!minimal && (
            <nav className="hidden sm:flex items-center gap-1">
              <Link to="/" className={navLinkClass(location.pathname === '/')}>
                <Users className="h-4 w-4" />
                Join
              </Link>
              <Link
                to="/display"
                className={navLinkClass(location.pathname.startsWith('/display'))}
              >
                <Monitor className="h-4 w-4" />
                Live Display
              </Link>
              <Link
                to="/admin"
                className={navLinkClass(location.pathname.startsWith('/admin'))}
              >
                <Shield className="h-4 w-4" />
                Admin
              </Link>
            </nav>
          )}

          <button
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#8DABCF]/30 bg-[#F8E9D9]/60 dark:bg-[#252a3f] text-[#1c2030] dark:text-[#F8E9D9] hover:border-[#FF69AF] transition-colors cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4 text-[#F8E9D9]" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </header>
  );
}
