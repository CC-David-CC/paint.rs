const shaPattern = /^[0-9a-f]{64}$/;
function relativePath(value) {
  const name = value?.replace(/^\//, '');
  if (!name || name.split('/').some(part => !part || part === '.' || part === '..' || /[\\\x00-\x1f]/.test(part))) {
    throw Error('Choose a file in your workspace.');
  }
  return name;
}

export function mount(host) {
  const session = host.session();
  const owner = host.storage.workspaceOwner();
  const stop = new AbortController();
  const {signal} = stop;
  const element = document.createElement('section');
  element.className = 'window-content paint-rs';
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = new URL('./webos/app.css', import.meta.url);
  const toolbar = document.createElement('div');
  toolbar.className = 'paint-rs-files';
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', 'Paint files');
  const frame = document.createElement('iframe');
  frame.title = 'Paint.RS editor';
  frame.allow = 'clipboard-read; clipboard-write';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.textContent = 'Starting Paint.RS…';
  const buttons = [];
  let ctx, unregister, pendingWrite, attached, loaded = false, paused = false;
  let binding;
  const ready = new Promise((resolve, reject) => { attached = {resolve, reject}; });
  ready.catch(() => {});

  function check() {
    if (signal.aborted || host.session() !== session || host.storage.workspaceOwner() !== owner || (ctx && !ctx.valid())) {
      throw new DOMException('The Files session ended.', 'AbortError');
    }
    if (paused) throw Error('Files are being transferred.');
  }
  function command(action, data = {}) {
    const detail = {action, ...data};
    frame.contentWindow.dispatchEvent(new frame.contentWindow.CustomEvent('paint-workspace-command', {detail}));
    return detail;
  }
  function button(label, action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.disabled = true;
    b.addEventListener('click', () => { check(); command(action); frame.focus(); }, {signal});
    toolbar.append(b); buttons.push(b);
    return b;
  }
  button('Open', 'open');
  button('Save', 'save');
  button('Save as', 'saveAs');
  button('Add layer', 'addLayer').className = 'paint-rs-compact';
  toolbar.append(status);
  element.append(style, toolbar, frame);

  function bind(path, sha256) {
    if (!shaPattern.test(sha256)) throw Error('Files could not confirm the revision.');
    binding = {path, sha256};
    host.desktop.updateAccountFileBinding(host.w, {owner, ...binding});
  }
  function makeHandle(path, sha256) {
    const name = path.split('/').at(-1);
    return {
      name,
      async getFile() {
        check();
        const file = await ctx.files.read(path, {signal});
        check();
        if (file.sha256 !== sha256) throw Error('This image changed in Files. Open its current revision.');
        return new File([file.data], name);
      },
      async createWritable() {
        check();
        let blob;
        return {
          async write(bytes) { check(); blob = new Blob([bytes], {type:'application/octet-stream'}); },
          async close() {
            check();
            if (!blob || pendingWrite) throw Error('Another file write is in progress.');
            pendingWrite = ctx.files.write(path, blob, sha256, {signal});
            try {
              const result = await pendingWrite;
              check();
              bind(path, result.sha256); sha256 = result.sha256;
              status.textContent = 'Saved ' + name;
            } catch (error) {
              status.textContent = error.status === 409 ? 'This file changed. Save as a new file to keep your edits.' : error.message;
              throw error;
            } finally { pendingWrite = null; blob = null; }
          },
          async abort() { blob = null; }
        };
      }
    };
  }
  async function open({accept}) {
    check();
    const extensions = String(accept).split(',').filter(v => /^\.[a-z0-9]+$/i.test(v));
    const selected = await host.storage.pickWorkspaceFile({extensions, signal});
    check();
    if (!selected) return [];
    const path = relativePath(selected);
    const revision = await ctx.files.version(path);
    check();
    bind(path, revision.sha256);
    return [{name:path.split('/').at(-1), handle:makeHandle(path, revision.sha256)}];
  }
  async function save({name:suggested, extensions}) {
    check();
    const folder = await host.storage.pickWorkspaceFile({foldersOnly:true, signal});
    check();
    if (!folder) return null;
    let name = await host.ui.prompt('File name', {title:'Save Paint.RS image to Files', value:suggested, confirmLabel:'Save', signal});
    check();
    if (name == null) return null;
    name = name.trim();
    if (!name || /[/\\]/.test(name)) throw Error('Enter one image file name.');
    if (!/\.[a-z0-9]+$/i.test(name)) name += extensions[0] || '.pdn';
    const path = relativePath((folder === '/' ? '' : folder + '/') + name);
    return {name, handle:makeHandle(path, binding?.path === path ? binding.sha256 : null)};
  }
  async function start() {
    ctx = await host.storage.workspaceFileContext();
    check();
    if (ctx.owner !== owner) throw Error('This window belongs to another Files workspace.');
    const file = host.w.launchContext;
    let opening;
    if (file) {
      if (file.storage !== 'account' || file.owner !== owner) throw Error('Open a Paint.RS document from your Files.');
      const path = relativePath(file.path);
      const revision = await ctx.files.version(path);
      check();
      if (!file.restore && revision.sha256 !== file.sha256) throw Error('This image changed in Files. Open its current revision.');
      bind(path, revision.sha256);
      opening = makeHandle(path, revision.sha256);
    }
    unregister = ctx.registerFileWriter?.(async () => {
      if (pendingWrite) await pendingWrite;
      const state = loaded && command('query');
      if (state && (state.dirty || state.busy)) throw Error('Finish editing and save your Paint.RS images before transferring Files.');
      paused = true; frame.inert = true;
      return () => { paused = false; frame.inert = false; };
    });
    frame.addEventListener('paint-workspace-attach', () => {
      check();
      const child = frame.contentWindow;
      Object.defineProperty(child, 'paintWorkspace', {value:{open, save}});
      child.addEventListener('paint-workspace-ready', () => {
        check(); loaded = true;
        for (const b of buttons) b.disabled = false;
        if (opening) command('opened', {handle:opening});
        status.textContent = opening ? opening.name : '';
        attached.resolve();
      }, {once:true, signal});
    }, {signal});
    frame.src = new URL('./webos/native/index.html', import.meta.url);
  }
  start().catch(error => { status.textContent = error.message; attached.reject(error); });
  return {
    element, ready, focus:() => frame.focus(),
    inspect:() => ({ready:loaded, ...(loaded ? command('query') : {}), path:binding?.path ?? null}),
    async requestClose() {
      if (pendingWrite) await pendingWrite;
      if (!loaded) return true;
      const state = command('query');
      return (!state.dirty && !state.busy) || host.ui.confirm('Close Paint.RS and discard unsaved changes?', {confirmLabel:'Discard and close',signal});
    },
    dispose() { unregister?.(); stop.abort(); attached.reject(new DOMException('Paint.RS closed.', 'AbortError')); frame.remove(); }
  };
}
