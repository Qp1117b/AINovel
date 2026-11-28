import { createRoot } from 'react-dom/client';

import flowCss from '@xyflow/react/dist/style.css?inline';
import appCss from './styles.css?inline';
import { App } from './App';

const host = document.getElementById('studio');
if (!host) throw new Error('缺少 #studio 挂载点');

// Shadow DOM 隔离：酒馆/桌面的全局样式进不来，画布样式也不外泄。
const shadow = host.attachShadow({ mode: 'open' });

const flowStyle = document.createElement('style');
flowStyle.textContent = flowCss;

const appStyle = document.createElement('style');
appStyle.textContent = appCss;

const mount = document.createElement('div');
mount.className = 'studio-surface';

shadow.append(flowStyle, appStyle, mount);

createRoot(mount).render(<App />);
