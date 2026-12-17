(function () {
    if (window.__toolkitGithubMentionLoaded) return;
    window.__toolkitGithubMentionLoaded = true;

    const ACTIVE_ATTR = 'data-toolkit-mention-active';
    // GitHub fetches suggestions asynchronously; treat the list as final once it stops changing for this long.
    const SETTLE_MS = 200;
    const GIVE_UP_MS = 2000;

    const style = document.createElement('style');
    style.textContent = `[role="option"][${ACTIVE_ATTR}] { background-color: var(--bgColor-accent-muted, rgba(56,139,253,0.15)) !important; }`;
    (document.head || document.documentElement).appendChild(style);

    let activeIndex = -1;
    let activeList = null;
    let pendingAutoSelect = null;

    function isVisible(el) {
        return !!el && el.isConnected && el.getClientRects().length > 0;
    }

    function isTextField(el) {
        return el instanceof HTMLTextAreaElement;
    }

    function mentionQuery(field) {
        if (!isTextField(field) || field.selectionStart !== field.selectionEnd) return null;
        const before = field.value.slice(0, field.selectionStart);
        const match = before.match(/(?:^|[\s(])@([\w-]*)$/);
        return match ? match[1] : null;
    }

    function findList(field) {
        const ids = (field.getAttribute('aria-controls') || '').split(/\s+/).filter(Boolean);
        for (const id of ids) {
            const el = document.getElementById(id);
            if (isVisible(el) && el.querySelector('[role="option"]')) return el;
        }
        const expander = field.closest('text-expander');
        if (expander) {
            const el = Array.from(expander.querySelectorAll('[role="listbox"]')).find(isVisible);
            if (el) return el;
        }
        // React-based UIs render the suggestions in an overlay outside the field's subtree.
        return Array.from(document.querySelectorAll('[role="listbox"]'))
            .find((el) => isVisible(el) && el.querySelector('[role="option"]')) || null;
    }

    function optionsOf(list) {
        return Array.from(list.querySelectorAll('[role="option"]'))
            .filter((el) => isVisible(el) && el.getAttribute('aria-disabled') !== 'true');
    }

    function highlight(list, options, index) {
        list.querySelectorAll(`[${ACTIVE_ATTR}]`).forEach((el) => el.removeAttribute(ACTIVE_ATTR));
        options.forEach((el, i) => el.setAttribute('aria-selected', i === index ? 'true' : 'false'));
        const target = options[index];
        if (!target) return;
        target.setAttribute(ACTIVE_ATTR, '');
        target.scrollIntoView({ block: 'nearest' });
    }

    function commit(option) {
        option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        option.click();
    }

    function cancelAutoSelect() {
        if (!pendingAutoSelect) return;
        pendingAutoSelect.observer.disconnect();
        clearTimeout(pendingAutoSelect.settleTimer);
        clearTimeout(pendingAutoSelect.giveUpTimer);
        pendingAutoSelect = null;
    }

    function scheduleAutoSelect(field) {
        cancelAutoSelect();
        const state = { observer: null, settleTimer: 0, giveUpTimer: 0 };
        pendingAutoSelect = state;

        const check = () => {
            if (pendingAutoSelect !== state) return;
            if (document.activeElement !== field || mentionQuery(field) !== '') return cancelAutoSelect();
            const list = findList(field);
            if (!list) return;
            const options = optionsOf(list);
            cancelAutoSelect();
            if (options.length === 1) commit(options[0]);
        };
        const restartSettle = () => {
            clearTimeout(state.settleTimer);
            state.settleTimer = setTimeout(check, SETTLE_MS);
        };

        state.observer = new MutationObserver(restartSettle);
        state.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
        state.giveUpTimer = setTimeout(cancelAutoSelect, GIVE_UP_MS);
        restartSettle();
    }

    document.addEventListener('input', (event) => {
        const field = event.target;
        if (!isTextField(field)) return;
        activeIndex = -1;
        activeList = null;
        // Only a freshly typed "@" triggers auto-select, so narrowing the list while typing a name never commits on its own.
        if (event.inputType === 'insertText' && event.data === '@' && mentionQuery(field) === '') {
            scheduleAutoSelect(field);
        } else {
            cancelAutoSelect();
        }
    }, true);

    // Capture on window so this runs before GitHub's own key handlers on the field.
    window.addEventListener('keydown', (event) => {
        if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
        const field = document.activeElement;
        if (mentionQuery(field) === null) return;
        const list = findList(field);
        if (!list) return;
        const options = optionsOf(list);
        if (!options.length) return;

        if (list !== activeList || activeIndex >= options.length) {
            activeList = list;
            const preselected = options.findIndex((el) => el.getAttribute('aria-selected') === 'true');
            activeIndex = preselected;
        }

        if (event.key === 'Enter') {
            cancelAutoSelect();
            commit(options[Math.max(activeIndex, 0)]);
            activeIndex = -1;
            activeList = null;
        } else {
            const step = event.key === 'ArrowDown' ? 1 : -1;
            activeIndex = activeIndex < 0
                ? (step > 0 ? 0 : options.length - 1)
                : (activeIndex + step + options.length) % options.length;
            highlight(list, options, activeIndex);
        }
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);
})();
