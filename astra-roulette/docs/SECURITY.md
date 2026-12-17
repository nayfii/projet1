# Security, privacy and scope

- **Scope**: research software. It observes a video and estimates physical quantities. It has
  no betting feature, places no stake and never interacts with the observed page.
- **Capture**: only the source the user selects in the operating system's own dialog. Inside
  it, only the roulette region is processed. Protected (DRM) content is not circumvented.
- **Local by default**: frames go from the capture page to the engine over a loopback
  WebSocket (127.0.0.1). Nothing leaves the computer unless Astra consent is switched on.
- **Data sent to OpenAI (only with consent, off by default)**: low-rate crops of the wheel
  region from the sliding buffer, numeric measurements and model outputs. Never: the rest of
  the screen, other windows, account or personal information. Requests use `store:false`.
  We do not claim any data-residency or retention guarantee on OpenAI's side.
- **Selection sandbox**: a drawn grid inside the app. It highlights and logs; it never clicks, types, or sends anything
  to another window, page or service. A reference screenshot chosen by the user stays in the browser memory (not uploaded).
- **User experiment videos** are stored locally under the artifacts folder; independent-test results are hidden in the UI.
- **Astra teacher**: only wheel-region frames of the first 5 s of train/validation clips, and numeric reports; never test clips.
- **API key**: read from the `OPENAI_API_KEY` environment variable on the server process only;
  never sent to the UI, never logged, never written to disk; `.env` is git-ignored.
- **Storage**: SQLite file on the local machine (sessions, predictions made *before* each
  result, results, Astra events). No video is stored.
- **Dataset**: RouletteVision (Hugging Face) and its GitHub repository declare **no licence**.
  The videos and anything derived from them (observations, trained models) are therefore not
  redistributed in this repository; only our own code is.
- **Using it on a real operator's stream** may breach that operator's terms of use and, in
  some places, the law. That is the user's responsibility and is outside what was tested.
