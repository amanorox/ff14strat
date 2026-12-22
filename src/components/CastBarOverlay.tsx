import React from 'react';
import { EvaluatedFrame } from '../engine/interpolate';

interface CastBarOverlayProps {
  frame: EvaluatedFrame;
}

export const CastBarOverlay: React.FC<CastBarOverlayProps> = ({ frame }) => {
  if (frame.activeCasts.length === 0) return null;

  return (
    <div className="pointer-events-none absolute top-3 left-1/2 z-10 flex w-full max-w-md -translate-x-1/2 flex-col gap-1.5 px-4">
      {frame.activeCasts.map((cast) => (
        <div
          key={cast.id}
          className="overflow-hidden rounded-lg border border-amber-500/40 bg-slate-950/90 px-3 py-1.5 shadow-lg shadow-black/50 backdrop-blur-sm"
        >
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="font-bold tracking-wide text-amber-200">
              <span className="mr-1.5 text-[10px] font-medium text-purple-300">
                [{cast.actorName}]
              </span>
              {cast.castName}
            </span>
            <span className="font-mono text-[11px] font-semibold text-amber-300">
              {cast.remainingSec.toFixed(1)}s
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full rounded-full transition-none ${
                cast.color ? '' : 'bg-gradient-to-r from-amber-500 via-orange-400 to-yellow-200'
              }`}
              style={{
                width: `${Math.min(100, cast.progress * 100)}%`,
                backgroundColor: cast.color || undefined,
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
};
