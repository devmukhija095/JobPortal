import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ringArcs } from '../lib/run-steps';
import { ApplyPilotStackLockup } from './BrandMark';

interface SplashScreenProps {
  /** Shown only when the app is still loading after the animation has finished. */
  message?: string;
  /** How long the animation plays before the logo moves to the sign-in page. */
  beatMs?: number;
  ready?: boolean;
  onComplete: () => void;
}

const RING = ringArcs(5, 82, 15);
const FLY_MS = 760;

/**
 * A glass disc draws the five-part ring, the ring closes into the round Horizon badge, the
 * coral ground rises, the A is drawn and the name appears. Then the logo travels to the exact place of the logo on the sign-in page. Click to skip.
 */
export function SplashScreen({
  message = 'Getting things ready…',
  beatMs = 2650,
  ready = true,
  onComplete,
}: SplashScreenProps) {
  const [phase, setPhase] = useState<'go' | 'end' | 'land'>('go');
  const logoRef = useRef<SVGSVGElement>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const id = window.setTimeout(
      () => setPhase((p) => (p === 'go' ? 'end' : p)),
      reduced ? 900 : beatMs,
    );
    return () => window.clearTimeout(id);
  }, [beatMs]);

  useEffect(() => {
    const skip = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') setPhase((p) => (p === 'go' ? 'end' : p));
    };
    window.addEventListener('keydown', skip);
    return () => window.removeEventListener('keydown', skip);
  }, []);

  useEffect(() => {
    if (phase === 'end' && ready) setPhase('land');
  }, [phase, ready]);

  useEffect(() => {
    if (phase !== 'land') return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const from = logoRef.current?.getBoundingClientRect();
    const to = document.querySelector('[data-login-logo] svg')?.getBoundingClientRect();
    const finish = () => onCompleteRef.current();
    if (!logoRef.current || !from?.width || !to?.width) {
      const id = window.setTimeout(finish, 300);
      return () => window.clearTimeout(id);
    }
    const flight = logoRef.current.animate(
      [
        { transform: 'none' },
        {
          transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width})`,
        },
      ],
      { duration: reduced ? 1 : FLY_MS, easing: 'cubic-bezier(.65,0,.2,1)', fill: 'forwards' },
    );
    flight.onfinish = finish;
    return () => {
      flight.onfinish = null;
      flight.cancel();
    };
  }, [phase]);

  return (
    <div
      className={`ap-splash ${phase === 'go' ? 'go' : phase === 'end' ? 'end' : 'end land'}`}
      title="Click to skip"
      onClick={() => setPhase((p) => (p === 'go' ? 'end' : p))}
    >
      <div className="ap-splash-bg" />
      <div className="ap-splash-orb">
        <svg viewBox="0 0 200 200" aria-hidden="true">
          {RING.map((d, i) => (
            <path key={d} d={d} pathLength={1} style={{ '--i': i } as CSSProperties} />
          ))}
        </svg>
      </div>
      <ApplyPilotStackLockup ref={logoRef} animated className="ap-splash-logo" />
      <p role="status" className="absolute inset-x-0 bottom-[8vh] text-center text-muted">
        {phase === 'end' && !ready ? message : ''}
      </p>
    </div>
  );
}
