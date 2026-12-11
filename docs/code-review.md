# Implementation review

Date: December 10, 2026. Scope: source inspection and execution checks of the delivered code. This is a tool-assisted implementation review, not a claimed teammate pull-request review.

| Finding | Evidence and disposition |
| --- | --- |
| Pucker and smile need an explicit policy boundary | `timedDemoDecision` changes only decisions whose top class is horizontal or confirm. Boundary and family-rejection tests pass. The UI labels the new policy as Timing trial. |
| Model accuracy and application-policy accuracy are separate | The saved CNN replays at 28/30. The message board has changed duration rules. README, report, and UI identify the older result rather than applying it to the new policy. |
| Data revisions must preserve earlier work | Import backs up the current dataset. Revisions archive model and evaluation history. Legacy-practice import skips duplicates. Tests cover these cases. |
| Final-test leakage is guarded in fitting | Training normalization comes from training examples. Tests alter final-test data and verify fitting inputs and fingerprints remain unchanged. Validation still selects models and thresholds. |
| A continuous hold must not commit a message twice | The episode gate emits on release. A streaming test checks one move per episode and two separate long gestures for a committed message. |
| Reconnection must not restart control | `disconnect()` stops control and clears pending selection. Regression tests verify that returning samples leave the controller inactive. |
| Current storage differs from the original P1 constraint | Explicit Record run saves waveform and events. Training collection also automatically persists waveform trials; there is no separate consent dialog. The report marks CON-02 as partial. |
| Response target exceeds the present design | The adaptive release delay is 650 ms before later work, above P1's 500 ms target. The timeout is polled at 100 ms intervals, so its one-second threshold is not an exact wall-clock guarantee. These are documented, not silently declared passed. |
| Original README mixed several generations of the system | Reorganized the current setup and moved version history into `docs/history/`. Added separate user, reference, developer, and evaluation documents. |

The review did not change the recognizer, trained weights, collection data, or application controls. The new validation replay script loads the saved model and evaluates its existing validation records without training.
