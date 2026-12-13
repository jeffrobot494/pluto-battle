# Results review

We selected the **two-line tab**. At 320×568 the strip was 48 px tall but shortened the promotion count to an unlabeled star and fraction. The 57 px tab retained “View report” and “14 ready” alongside the deaths and balance. Both cleared the audio button, left the battlefield available to zoom, and put the larger Next Mission first on a non-final victory. The gold Promote All action stays above navigation. The report scrolls on short screens.

Run `npm run test:promotions:browser` to regenerate both variants from the same outcomes in `artifacts/pluto-loop/results/`. The script uses a local test catalog and deterministic injected outcomes with placement deployment, including a 14-way tie, a fallen leader, a finale, defeat, and a six-figure balance. The review builds support `?results=strip` or `?results=tab`. Production always uses the tab.

The battle saves automatically. A promotion is a separate save, and the UI waits for confirmation before reporting ranks gained. Leaving via a destination with awards pending gives the player a choice to promote everyone or inspect each soldier. Closing the page loses unclaimed honors as before. Confirmed awards are part of the saved army. The capture receipt counts a soldier raised by both the campaign bonus and an individual award once in the people total.

These checks use browser emulation and local storage doubles. Device safe areas, physical touch behavior, hosted persistence and human discoverability still require playtesting.
