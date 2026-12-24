import React from 'react';
import ReactDOM from 'react-dom/client';
import './theme/tokens.css';
import './theme/base.css';
import './index.css';

const root = ReactDOM.createRoot(document.getElementById('root'));
// The desktop application marks the page it serves to other devices.
(window.timoxRemote ? import('./RemoteApp') : import('./App')).then(({ default: Page }) => root.render(
  <React.StrictMode>
    <Page />
  </React.StrictMode>
));
