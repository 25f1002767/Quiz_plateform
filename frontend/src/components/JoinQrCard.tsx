import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, QrCode } from 'lucide-react';

interface JoinQrCardProps {
  roomCode: string;
  size?: number;
  compact?: boolean;
}

export function JoinQrCard({ roomCode, size = 180, compact = false }: JoinQrCardProps) {
  const [copied, setCopied] = useState(false);
  const joinUrl = `${window.location.origin}/?room=${encodeURIComponent(roomCode)}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className={`flex flex-col items-center text-center ${compact ? 'gap-2' : 'gap-3'}`}>
      <div className="rounded-2xl bg-[#FFFFFF] p-3 shadow-md ring-2 ring-[#FF69AF]/40">
        <QRCodeSVG
          value={joinUrl}
          size={size}
          bgColor="#FFFFFF"
          fgColor="#1c2030"
          level="M"
        />
      </div>

      {!compact && (
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#8DABCF]">
            <QrCode className="h-3.5 w-3.5 text-[#FF69AF]" />
            Scan to Join Instantly
          </div>
          <div className="flex items-center justify-center gap-2">
            <span className="rounded-lg bg-[#1c2030] dark:bg-[#F8E9D9] px-3 py-1 font-mono text-sm font-bold tracking-widest text-[#FF69AF] dark:text-[#1c2030]">
              {roomCode}
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-lg border border-[#8DABCF]/35 px-2.5 py-1 text-xs font-semibold text-[#1c2030] dark:text-[#F8E9D9] hover:border-[#FF69AF] cursor-pointer"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy Link'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
