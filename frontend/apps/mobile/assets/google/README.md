# Кнопка «Продолжить с Google»

Вид кнопки задаёт [Google](https://developers.google.com/identity/branding-guidelines), не токены Steady.

- `g-light.png`, `g-dark.png` и их `@2x`–`@4x` – знак «G» 20 × 20, вырезан без изменений из кнопок [набора Google](https://developers.google.com/static/identity/images/signin-assets.zip), папка `Android + Web`, `Show text=No, Shape=Square`, темы Light и Dark. Фон у знака тот же, что у кнопки.
- `GoogleSans-Medium.ttf` – Google Sans Medium, латиница и кириллица. Собран из файлов `latin` и `cyrillic` пакета `@fontsource/google-sans` 5.3.5 (`fontTools.merge`): React Native не читает WOFF2. Лицензия – `OFL.txt`.
