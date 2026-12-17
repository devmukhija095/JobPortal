import type { Transition } from 'motion/react';

export const motionTokens = {
  duration: {
    instant: 0.12,
    fast: 0.18,
    normal: 0.3,
  },
  easing: {
    smooth: [0.16, 1, 0.3, 1] as const,
    sharp: [0.4, 0, 0.2, 1] as const,
  },
  distance: {
    sm: 8,
    md: 16,
    lg: 28,
  },
  scale: {
    press: 0.97,
    subtle: 0.985,
  },
};

export const springs = {
  snappy: {
    type: 'spring',
    stiffness: 460,
    damping: 36,
    mass: 0.8,
  } satisfies Transition,
  gentle: {
    type: 'spring',
    stiffness: 340,
    damping: 32,
    mass: 0.9,
  } satisfies Transition,
  instant: {
    duration: motionTokens.duration.instant,
    ease: motionTokens.easing.smooth,
  } satisfies Transition,
};
