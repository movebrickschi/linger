import { $ as ref, T as onMounted, g as defineComponent, m as h } from './charts-DX6sMDDk.js';
import { f as invoke } from './vendor-6gxvPASS.js';

const statusLabels = {
  detected: '已检测到',
  notDetected: '未检测到',
  incomplete: '安装不完整',
  unsupported: '当前系统不支持',
  unknown: '无法确认',
};
const versionLabels = {
  current: '已是最新',
  available: '可更新',
  managed: '由安装渠道管理',
  failed: '检查或更新失败',
  updated: '更新完成',
};

const kindLabel = variant => variant.kind === 'cli' ? 'CLI' : '桌面版';
const detected = product => product.variants.some(variant => variant.installation?.status === 'detected');

function productMatches(product, query) {
  const words = [product.id, product.name];
  for (const variant of product.variants) {
    words.push(variant.name, kindLabel(variant), ...(variant.commands || []));
  }
  return words.join(' ').toLowerCase().includes(query.trim().toLowerCase());
}

function versionDetails(variant, actions) {
  const version = variant.versionCheck || {};
  const guide = version.guide || variant.guide;
  const installed = variant.installation?.status === 'detected';
  if (!variant.versionCheck && (installed || !guide)) return null;
  return h('div', { class: 'client-inventory__version', 'data-version-status': version.status }, [
    version.currentVersion && h('p', null, ['已安装 ', h('code', null, version.currentVersion)]),
    version.status === 'available' && version.latestVersion && h('p', null, ['可用版本 ', h('code', null, version.latestVersion)]),
    version.channel && h('p', null, '安装渠道 · ' + version.channel),
    version.checkedAt && h('p', null, '检查时间 · ' + new Date(version.checkedAt).toLocaleString()),
    version.detail && h('p', null, version.detail),
    h('div', { class: 'client-inventory__actions' }, [
      version.canUpdate && h('button', {
        type: 'button', disabled: actions.busy,
        class: 'client-inventory__update', onClick: () => actions.update(variant),
      }, actions.pending === variant.id ? '正在更新…' : version.updateLabel || '更新到 ' + version.latestVersion),
      guide && h('button', {
        type: 'button', disabled: actions.busy,
        class: 'client-inventory__guide', onClick: () => actions.openGuide(guide),
      }, installed ? '官方更新说明' : '安装说明'),
    ]),
  ]);
}

function productRow(product, choice, actions) {
  const variants = product.variants;
  const integrated = variants.filter(variant => variant.engine);
  const selected = integrated.find(variant => variant.id === choice?.defaultVariant) || integrated[0];
  const showNames = variants.length > 1;
  return h('details', { key: product.id, class: 'client-inventory__product', 'data-product': product.id }, [
    h('summary', null, [
      h('strong', null, product.name),
      h('span', { class: 'client-inventory__variants' }, variants.map(variant => {
        const status = variant.installation?.status;
        return h('span', { key: variant.id, class: 'client-inventory__variant', 'data-variant': variant.id }, [
          h('span', null, showNames ? variant.name : kindLabel(variant)),
          h('span', { class: 'client-inventory__connection', 'data-integrated': Boolean(variant.engine) }, variant.engine ? 'Linger 已接入' : '仅识别'),
          h('span', { class: 'client-inventory__installation', 'data-status': status }, [
            statusLabels[status] || statusLabels.unknown,
            versionLabels[variant.versionCheck?.status] && h('span', { class: 'client-inventory__version-label' }, versionLabels[variant.versionCheck.status]),
          ]),
        ]);
      })),
      h('i', { class: 'bx bx-chevron-down', 'aria-hidden': 'true' }),
    ]),
    h('div', { class: 'client-inventory__details' }, [
      integrated.length > 1 ? h('label', { class: 'client-inventory__default' }, [
        '新建会话使用',
        h('select', {
          value: selected?.id, disabled: actions.busy,
          'aria-label': product.name + '的新会话客户端',
          onChange: event => {
            const next = event.target.value;
            event.target.value = selected.id;
            actions.setDefault(product.id, next);
          },
        }, integrated.map(variant => h('option', {
          value: variant.id, disabled: variant.installation?.status !== 'detected' || variant.installation?.canStart === false,
        }, variant.name))),
      ]) : selected && h('p', { class: 'client-inventory__default' }, '新建会话使用 ' + selected.name),
      ...variants.map(variant => {
        const info = variant.installation || {};
        const commands = variant.commands || [];
        return h('div', { key: variant.id }, [
          h('strong', null, variant.name),
          info.path && h('p', null, ['安装位置 ', h('code', null, info.path)]),
          commands.length > 0 && h('p', null, ['识别命令 ', h('code', null, commands.join('、'))]),
          variant.requiredCommands?.length > 0 && h('p', null, ['所需命令 ', h('code', null, variant.requiredCommands.join('、'))]),
          info.detail && h('p', null, info.detail),
          !info.path && !info.detail && !commands.length && h('p', null, statusLabels[info.status] || statusLabels.unknown),
          versionDetails(variant, actions),
        ]);
      }),
    ]),
  ]);
}

export const ClientInventory = defineComponent({
  name: 'LingerClientInventory',
  setup() {
    const products = ref(null);
    const sessionClients = ref([]);
    const query = ref('');
    const pending = ref('');
    const error = ref('');
    const feedback = ref('');

    async function perform(action, operation, errorText) {
      if (pending.value) return;
      pending.value = action;
      error.value = '';
      feedback.value = '';
      try {
        await operation();
      } catch (cause) {
        error.value = errorText + '。' + String(cause?.message || cause || '');
      } finally {
        pending.value = '';
      }
    }
    function showInventory(inventory) {
      if (!Array.isArray(inventory?.products)) throw new Error('无有效的客户端目录');
      sessionClients.value = inventory.sessionClients || [];
      products.value = inventory.products;
    }
    const refresh = () => perform('detect', async () => showInventory(await invoke('get_client_inventory')), '读取本机客户端失败');
    const check = () => perform('check', async () => {
      showInventory(await invoke('check_client_versions'));
      feedback.value = '版本检查已完成';
    }, '读取客户端版本失败');
    const update = variant => perform(variant.id, async () => {
      const result = await invoke('update_client_installation', {
        variantId: variant.id, checkedAt: variant.versionCheck.checkedAt,
      });
      if (result.status === 'delegated') {
        variant.versionCheck = { ...variant.versionCheck, canUpdate: false, detail: result.detail };
        feedback.value = variant.name + ' 更新入口已打开。' + result.detail;
        return;
      }
      variant.versionCheck = result;
      if (result.status === 'updated') feedback.value = variant.name + ' 已更新至 ' + result.currentVersion;
      else error.value = variant.name + ' 更新未完成。' + (result.detail || '请重新检查版本');
    }, variant.name + ' 更新受阻');
    const setDefault = (productId, variantId) => perform('selection', async () => {
      await invoke('set_default_client_variant', { productId, variantId });
      sessionClients.value = sessionClients.value.map(group => group.id === productId ? { ...group, defaultVariant: variantId } : group);
      feedback.value = '新会话默认客户端已保存';
    }, '保存客户端选择失败');
    const openGuide = url => perform('guide', () => invoke('open_external', { url }), '打开官方说明失败');
    onMounted(refresh);
    return () => {
      const list = (products.value || []).filter(product => productMatches(product, query.value));
      const actions = { update, setDefault, openGuide, pending: pending.value, busy: Boolean(pending.value) };
      return h('div', { class: 'client-inventory' }, [
        h('div', { class: 'client-inventory__header' }, [
          h('h2', null, '客户端管理'),
          h('div', { class: 'client-inventory__actions' }, [
            h('button', { type: 'button', class: 'client-inventory__refresh', disabled: actions.busy, onClick: refresh }, [
              h('i', { class: 'bx bx-refresh', 'aria-hidden': 'true' }),
              pending.value === 'detect' ? '正在检测…' : '重新检测',
            ]),
            h('button', { type: 'button', class: 'client-inventory__check', disabled: actions.busy, onClick: check },
              pending.value === 'check' ? '正在检查…' : '检查全部更新'),
          ]),
        ]),
        h('p', { class: 'client-inventory__hint' }, '查看这台电脑上的客户端，以及 Linger 已接入的形态。'),
        h('label', { class: 'client-inventory__search' }, [
          h('i', { class: 'bx bx-search', 'aria-hidden': 'true' }),
          h('input', {
            type: 'search', placeholder: '搜索客户端或命令', 'aria-label': '搜索客户端或命令',
            value: query.value, onInput: event => { query.value = event.target.value; },
          }),
        ]),
        error.value && h('p', { role: 'alert', class: 'client-inventory__error' }, error.value),
        feedback.value && h('p', { role: 'status', class: 'client-inventory__feedback' }, feedback.value),
        products.value && h('p', { role: 'status', class: 'client-inventory__total' },
          query.value.trim() ? '找到 ' + list.length + ' 个客户端' :
            '共 ' + list.length + ' 个客户端 · 本机已检测到 ' + list.filter(detected).length + ' 个'),
        list.map(product => productRow(product, sessionClients.value.find(group => group.id === product.id), actions)),
        !pending.value && products.value && !list.length && h('p', { class: 'client-inventory__empty' },
          query.value.trim() ? '没有匹配的客户端。试试其他名称或命令。' : '当前目录为空。'),
      ]);
    };
  },
});
