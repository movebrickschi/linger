import { $ as ref, T as onMounted, g as defineComponent, h as defineAsyncComponent, m as vnode } from './charts-DX6sMDDk.js';
import { s as getCurrentWebviewWindow } from './vendor-6gxvPASS.js';
import {
  a as normalizeTheme, i as accentStyle, n as persistTheme, o as readTheme, r as themeStyle,
} from './colorTheme-CIeXqpaX.js';
import { Q as getActivationStatus, et as getLaunchTheme } from './tauriBridge-BTqWWwpF.js';

const ACCESS_CHANGED = 'linger:activation-access';
const UNAVAILABLE = 'activation_policy_unavailable';
const unavailableStatus = {
  activated: false,
  status: UNAVAILABLE,
  message: '暂时无法获取激活设置，请联网后重试',
};

export function createActivationApp({ AccessPage, LoadingPage, TitleBar, loadShell }) {
  const MainShell = defineAsyncComponent({
    loader: loadShell,
    loadingComponent: LoadingPage,
    delay: 0,
  });

  return defineComponent({
    name: 'App',
    setup() {
      const mainWindow = getCurrentWebviewWindow().label === 'linger-authorized-main';
      const theme = ref(readTheme());
      const access = ref(null);
      const entered = ref(false);
      const retrying = ref(false);
      const ipc = window.__TAURI_INTERNALS__;
      let readSequence = 0;

      function applyTheme(next) {
        theme.value = normalizeTheme(next ?? theme.value);
        persistTheme(theme.value);
      }

      async function refreshAccess(retry = false) {
        const sequence = ++readSequence;
        let status;
        try {
          status = retry ? await ipc.invoke('retry_activation_policy') : await getActivationStatus();
        } catch {
          status = unavailableStatus;
        }
        if (sequence !== readSequence) return;
        access.value = typeof status?.activated === 'boolean' ? status : unavailableStatus;
        if (access.value.activated) entered.value = true;
      }

      async function startAccessWatch() {
        if (ipc?.transformCallback) {
          const handler = ipc.transformCallback(() => void refreshAccess());
          await ipc.invoke('plugin:event|listen', {
            event: ACCESS_CHANGED, target: { kind: 'Any' }, handler,
          }).catch(() => {});
        }
        await refreshAccess();
      }

      async function retry() {
        retrying.value = true;
        try {
          await refreshAccess(true);
        } finally {
          retrying.value = false;
        }
      }

      function unavailablePage() {
        return vnode('div', { class: 'linger-ui-shell linger-ui-access-shell' }, [
          vnode(TitleBar),
          vnode('section', { class: 'linger-ui-access-gate', 'aria-label': '激活设置' }, [
            vnode('div', { class: 'linger-ui-access-gate__content' }, [
              vnode('div', { class: 'linger-ui-access-gate__notice' }, [
                vnode('p', { role: 'status' }, access.value.message || unavailableStatus.message),
                vnode('button', {
                  type: 'button', class: 'linger-activation-retry', disabled: retrying.value, onClick: retry,
                }, retrying.value ? '正在检查…' : '重新检查'),
              ]),
            ]),
          ]),
        ]);
      }

      applyTheme(theme.value);
      onMounted(() => {
        if (mainWindow) void startAccessWatch();
        void getLaunchTheme().then(applyTheme, () => applyTheme(theme.value));
      });

      return () => {
        const locked = mainWindow && access.value?.activated === false;
        const content = [];
        if (mainWindow && !access.value) content.push(vnode(LoadingPage));
        if (entered.value) {
          // Preserve the mounted shell and its in-flight work while input is locked.
          content.push(vnode('div', {
            key: 'main', class: 'linger-activation-content', inert: locked ? '' : undefined,
          }, [vnode(MainShell)]));
        }
        if (locked || !mainWindow) {
          const page = access.value?.status === UNAVAILABLE ? unavailablePage() : vnode(AccessPage);
          content.push(vnode('div', {
            key: 'access', class: entered.value ? 'linger-activation-lock' : 'linger-activation-content',
          }, [page]));
        }
        return vnode('div', {
          class: 'linger-ui-app-root',
          style: { ...themeStyle(theme.value), ...accentStyle(theme.value) },
        }, content);
      };
    },
  });
}
