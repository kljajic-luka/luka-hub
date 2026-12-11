# Premium motion feel: what makes a hybrid app feel native in 2026

## Summary

Hybrid apps feel native when scrolling, springs and touch response match the platform within one frame.
The biggest wins are cheap: native scroll containers, spring curves instead of easing, and no main-thread work during gestures.

## Findings

Users notice input latency above about 100 ms and dropped frames during scroll far more than they notice static visual polish [1][3].

![Figure 1: Frame drops users notice](assets/fig-01-frame-drops.png)

## Recommendations

1. Use the platform's native scroll container for every long list (C01), because custom JS scrolling misses the iOS rubber-band feel.
2. Replace easing curves with spring animations tuned to the platform (C02), because springs carry the velocity of the gesture.
3. Keep gesture handlers off the main thread (C04), because a 16 ms task during a swipe drops a frame.

## Risks and unknowns

Spring tuning differs between iOS versions [1].

## What would change these conclusions

A WebKit release that changes momentum scrolling.

## Claims

| ID | Claim or recommendation | Kind | Confidence | Sources |
|---|---|---|---|---|
| C01 | Use the native scroll container for long lists | recommendation | high | 1, 2 |
| C02 | Replace easing curves with platform-tuned springs | recommendation | medium | 1 |
| C03 | Users notice input latency above about 100 ms | fact | high | 3 |
| C04 | Keep gesture handlers off the main thread \| no sync layout | recommendation | high | 2, 3 |
| C05 | Spring tuning can drift between iOS versions | risk | low | 1 |
| C06 | A row with a bad kind | opinion | high | 1 |

## Sources

1. Apple Human Interface Guidelines: Motion. https://developer.apple.com/design/human-interface-guidelines/motion (2026-06-09)
2. WebKit blog: Scroll-driven animations. https://webkit.org/blog/ (2026-03-02)
3. Chrome for Developers: Interaction to Next Paint. https://web.dev/articles/inp (2025-11-20)
