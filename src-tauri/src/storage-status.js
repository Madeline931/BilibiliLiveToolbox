(() => {
    const key = 'toolboxStorageStatus';
    const update = () => {
        const target = document.getElementById('storage-status');
        if (target) target.textContent = document[key];
    };
    if (document.readyState === 'loading' && document[key] === undefined)
        document.addEventListener('DOMContentLoaded', update, {once: true});
    document[key] = '__STORAGE_TEXT__';
    if (document.readyState !== 'loading') update();
})();
