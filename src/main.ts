import '@fontsource/press-start-2p/latin-400.css';
import './style.css';
import { App } from './app/app';

const mount = document.querySelector<HTMLElement>('#app');
if (mount) new App(mount);
