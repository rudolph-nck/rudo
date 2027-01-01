import { createRoot } from 'react-dom/client';
import '@fontsource/plus-jakarta-sans/latin-400.css';
import '@fontsource/plus-jakarta-sans/latin-500.css';
import '@fontsource/plus-jakarta-sans/latin-600.css';
import '@fontsource/plus-jakarta-sans/latin-700.css';
import '@fontsource/plus-jakarta-sans/latin-800.css';
import '@fontsource/open-sans/latin-400.css';
import '@fontsource/open-sans/latin-600.css';
import '@fontsource/open-sans/latin-700.css';
import '@fontsource/open-sans/latin-800.css';
import './styles.css';
import './calm/mywork.css';
import './calm/drawer.css';
import './calm/overview.css';
import './calm/plan.css';
import './calm/intake.css';
import './calm/pages.css';
import './calm/sweep.css';
import './calm/player.css';
import './calm/dispatch.css';
import './calm/fixes.css';
import './calm/desk.css';
import './calm/deskday.css';
import './calm/inticket.css';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Splash, splashEnabled } from './components/Splash';
import { watchFavicon } from './components/logo';
import { launcherKey } from './store/storage';

launcherKey();
watchFavicon();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
    {splashEnabled() && <Splash />}
  </ErrorBoundary>,
);
