import '@fontsource-variable/rubik';
import '@fontsource/rubik-wet-paint';
import './style.css';
import { createGame } from './game/game.ts';

const container = document.querySelector<HTMLElement>('#app')!;
const game = createGame(container);
game.start();
// for playtest scripts; stripped from production builds
if (import.meta.env.DEV) (window as unknown as { __game: unknown }).__game = game;

if (import.meta.hot) {
  import.meta.hot.dispose(() => game.stop());
}
