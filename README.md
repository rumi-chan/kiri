<div align="center">
  <img src="src/assets/icon.png" alt="Kiri Logo" width="128" />
  <h1>Kiri</h1>
  <p><strong>Take control of your social media experience with essential privacy controls and media tools for Facebook and Instagram.</strong></p>
</div>

Kiri is a lightweight, open-source browser extension that adds missing features and privacy controls to Facebook and Instagram.

## ✨ Features

* 👻 **Ghost Mode:** Read messages, hide your typing indicator, and watch stories anonymously. (Supports E2EE chats).
* ⬇️ **Native Video Downloads:** Save high-quality MP4 videos directly from Facebook and Instagram feeds.
* 🎨 **Custom Reactions:** React to Facebook Stories with any emoji you want.
* 💬 **Keep Unsent Messages:** Save received text and available media when a message is unsent, and show the copy inside its original bubble. Supports E2EE chats and regular Messenger group chats.

Enable this feature before a message is unsent and reload existing Facebook tabs. Copies stay on your device for up to 7 days, with a limit of 200 messages, 25 MiB per attachment and 100 MiB of media in total. Turning the feature off deletes saved copies. Regular-chat media can be saved when Messenger supplies the deleted attachment's metadata and its direct Facebook media URL remains accessible; unavailable or redirected URLs are skipped. One attachment per message is retained. Messages already gone before the client observes their removal cannot be recovered.

E2EE media with inconsistent size metadata is retained only when its bytes match the attachment's SHA-256 hash.

## 🛠️ Tech Stack

* **Framework:** [WXT](https://wxt.dev/)
* **UI:** React 19, Tailwind CSS v4, Framer Motion, Radix UI
* **Tooling:** Bun, Vite

## 🚀 Getting Started

### Prerequisites

- [Bun](https://bun.sh/) (v1.0+)

### Installation

1. Clone the repository:
```bash
git clone https://github.com/rumi-chan/kiri.git
cd kiri
```

2. Install dependencies:
```bash
bun install
```

### Checks

```bash
bun run lint
bun run typecheck
bun run test
```

The test suite uses Vitest. Use `bun run test` to run the package script; `bun test` invokes Bun's built-in runner, which does not support all Vitest APIs used by these tests.

### Development

#### Chrome / Edge

1. Run the development server for Chrome:
```bash
bun dev:chrome
```
*(Use `bun dev:edge` for Microsoft Edge)*

2. Open your browser and navigate to the Extensions page (`chrome://extensions` or `edge://extensions`).
3. Enable **Developer mode**.
4. Click **Load unpacked**.
5. Select the `build/chrome-mv3` (or `build/edge-mv3`) directory located in the project root.

#### Firefox

1. Run the development server:
```bash
bun dev:firefox
```

2. Open Firefox and go to `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on...**
4. Select the `build/firefox-mv2/manifest.json` file.

> [!NOTE]  
> In Firefox, you are adding the extension in *temporary* mode. It will be removed when you close the browser.

## 📦 Publishing

### Manual Build

To build the extension for production:
```bash
bun run build          # Builds for all target browsers
bun run build:chrome   # Builds only for Chrome
bun run build:firefox  # Builds only for Firefox
```
The output `.zip` files will be generated in the `.wxt` or `build` directory, ready for upload to the Chrome Web Store and Firefox Add-ons.

### CI/CD

Publishing is automated via GitHub Actions:
1. Obtain all the [required API keys](https://wxt.dev/guide/essentials/publishing.html#github-action).
2. Set your API keys as [GitHub Secrets](https://docs.github.com/en/actions/security-guides/encrypted-secrets).
3. Run the `CI / Publish` workflow from the Actions tab.

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request. For major changes, please open an issue first to discuss what you would like to change.

1. Fork the Project
2. Create your Feature Branch (`git checkout -b feature/AmazingFeature`)
3. Commit your Changes using conventional commits (`git commit -m 'feat: Add some AmazingFeature'`)
4. Push to the Branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🌟 Star History

<a href="https://star-history.com/#rumi-chan/kiri&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=rumi-chan/kiri&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=rumi-chan/kiri&type=Date" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=rumi-chan/kiri&type=Date" />
 </picture>
</a>
