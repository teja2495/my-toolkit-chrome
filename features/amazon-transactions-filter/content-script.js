(function () {
    if (window.__toolkitAmazonTxnFilterLoaded) return;
    window.__toolkitAmazonTxnFilterLoaded = true;

    const STORAGE_KEY = 'amazonTransactions.filters';
    const LINK_SELECTOR = 'a[data-testid="transaction-link"]';
    const ROW_ATTR = 'data-toolkit-amzn-hidden-row'; // on Amazon's row wrappers that don't match
    const SHOWN_ATTR = 'data-toolkit-amzn-shown-row'; // rows checked and matching; others start hidden
    const ROOT_ID = 'toolkit-amzn-txn-root';
    const WALLET_ONLY_CLASS = 'tk-amzn-wallet-only';
    const CHROME_HIDDEN_ATTR = 'data-toolkit-amzn-chrome-hidden';
    const LIST_ATTR = 'data-toolkit-amzn-list';
    const ROWS_ATTR = 'data-toolkit-amzn-rows'; // Amazon's row container
    const PADDED_ATTR = 'data-toolkit-amzn-padded';
    const SCROLLER_ATTR = 'data-toolkit-amzn-scroller'; // the element that actually scrolls the rows
    const FIRST_ATTR = 'data-toolkit-amzn-first-row'; // first shown row: drop Amazon's divider above it
    const DIVIDER_ATTR = 'data-toolkit-amzn-top-divider'; // Amazon's separator element above the first shown row
    const BORDER_ATTR = 'data-toolkit-amzn-top-border'; // a wrapper whose border draws that line
    const FIT_CLASS = 'tk-amzn-fit';
    const BOTTOM_GAP = 32;
    const SIDEBAR_WIDTH = 300;
    const CARD_PADDING = 20; // bottom padding of Amazon's white list card
    const CARD_GAP = 24;
    const LOADING_TIMEOUT_MS = 6000;
    const UNPARSED_GRACE_MS = 1500; // rows that can't be read yet stay hidden this long, then show as-is
    const DATE_RE = /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/;
    const AMOUNT_RE = /^[-+−]?\$[\d,]+(?:\.\d+)?$/;

    // selectedCards empty = no card filter.
    const filters = { month: 'current', status: 'all', selectedCards: [] };
    // The remembered cards that appear among loaded transactions; others are ignored rather than hiding all.
    let activeCards = [];
    let loadingAtCount = -1; // row count when a page was requested; -1 = not loading
    let exhaustedAtCount = -1; // row count when Amazon last had nothing more to load
    let lastFilterSig = '';
    let loadingTimer = 0;
    let requestSeq = 0;
    let timeoutsAtCount = { count: -1, n: 0 }; // consecutive timeouts at one row count
    const firstSeen = new WeakMap(); // row -> time first seen unparsed
    let lastRenderSig = '';
    let scheduled = false;
    let topGapSet = false;

    try {
        chrome.storage.local.get(STORAGE_KEY, (res) => {
            const saved = res && res[STORAGE_KEY];
            if (saved) {
                if (['current', 'last', 'all'].includes(saved.month)) filters.month = saved.month;
                if (['all', 'pending', 'refunded'].includes(saved.status)) filters.status = saved.status;
                if (Array.isArray(saved.selectedCards)) filters.selectedCards = saved.selectedCards;
            }
            lastRenderSig = '';
            schedule();
        });
    } catch (_) { /* extension context gone; defaults are fine */ }

    function saveFilters() {
        try {
            chrome.storage.local.set({ [STORAGE_KEY]: { ...filters } });
        } catch (_) { /* ignore */ }
    }

    function isTransactionsPage() {
        return location.pathname.startsWith('/cpe/yourpayments/transactions');
    }

    function isOurs(node) {
        return !!node.closest?.(`#${ROOT_ID}`);
    }

    function parseRow(link) {
        const texts = Array.from(link.querySelectorAll('[data-testid="text"]'))
            .map((el) => el.textContent.trim())
            .filter(Boolean);
        const dateText = texts.find((t) => DATE_RE.test(t));
        const amountIdx = texts.findIndex((t) => AMOUNT_RE.test(t));
        if (!dateText || amountIdx < 0) return null;
        const date = new Date(dateText);
        if (Number.isNaN(date.getTime())) return null;

        const rawAmount = texts[amountIdx];
        const value = parseFloat(rawAmount.replace(/[^\d.]/g, '')) || 0;
        const amount = /^[-−]/.test(rawAmount) ? -value : value;
        const status = texts[amountIdx + 1] || '';
        const orderText = texts.find((t) => t.startsWith('Order #')) || '';
        const order = orderText.replace('Order #', '').trim();

        const name = (link.querySelector('[data-testid="method-details-name"]')?.textContent || '').trim();
        const number = (link.querySelector('[data-testid="method-details-number"]')?.textContent || '').trim();
        const card = number ? `${name || 'Card'} ••${number}` : name || 'Unknown';

        const key = [dateText, card, order, rawAmount, status].join('|');
        return { key, date, card, amount, status };
    }

    function monthRange() {
        if (filters.month === 'all') return { start: new Date(0), end: new Date(8.64e15) };
        const now = new Date();
        const offset = filters.month === 'last' ? -1 : 0;
        return {
            start: new Date(now.getFullYear(), now.getMonth() + offset, 1),
            end: new Date(now.getFullYear(), now.getMonth() + offset + 1, 1),
        };
    }

    const isPending = (t) => /pending/i.test(t.status);
    const isDeclined = (t) => /declin/i.test(t.status);
    const isRefund = (t) => /refund/i.test(t.status) || t.amount > 0;

    function matchesStatus(t) {
        switch (filters.status) {
            case 'pending': return isPending(t);
            case 'refunded': return isRefund(t);
            default: return true;
        }
    }

    function matches(t, { ignoreCard = false } = {}) {
        const { start, end } = monthRange();
        if (t.date < start || t.date >= end) return false;
        if (!matchesStatus(t)) return false;
        if (!ignoreCard && activeCards.length && !activeCards.includes(t.card)) return false;
        return true;
    }

    // Charges are negative on Amazon's page. Show spend as positive, and refunds as positive in the Refunded view.
    function totalOf(list) {
        const sum = list.filter((t) => !isDeclined(t)).reduce((acc, t) => acc + t.amount, 0);
        return filters.status === 'refunded' ? sum : -sum;
    }

    function money(n) {
        const abs = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        return `${n < -0.004 ? '−' : ''}$${abs}`;
    }

    function amazonLinks() {
        return Array.from(document.querySelectorAll(LINK_SELECTOR)).filter((l) => !isOurs(l));
    }

    // link -> row wrapper -> row list -> white card -> scroll view (Amazon's infinite list).
    function getAmazonList(links) {
        let node = links[0];
        for (let i = 0; i < 4 && node?.parentElement && node.parentElement !== document.body; i++) {
            node = node.parentElement;
        }
        return node && node !== links[0] ? node : null;
    }

    function el(tag, props = {}, children = []) {
        const node = document.createElement(tag);
        Object.entries(props).forEach(([k, v]) => {
            if (k === 'onClick') node.addEventListener('click', v);
            else if (k === 'className') node.className = v;
            else if (k === 'text') node.textContent = v;
            else node.setAttribute(k, v);
        });
        children.forEach((c) => c && node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
        return node;
    }

    function chip(label, active, onClick, extra) {
        return el('button', {
            type: 'button',
            className: `tk-chip${active ? ' tk-chip-active' : ''}`,
            'aria-pressed': String(active),
            onClick,
        }, [label, extra ? el('span', { className: 'tk-chip-extra', text: extra }) : null]);
    }

    function setFilter(patch) {
        Object.assign(filters, patch);
        saveFilters();
        schedule();
    }

    function buildFilters(container, all, matched) {
        const cards = Array.from(new Set(all.map((t) => t.card))).sort();
        container.replaceChildren();

        container.appendChild(el('div', { className: 'tk-total' }, [
            el('span', { className: 'tk-total-amount', text: money(totalOf(matched)) }),
            el('div', { className: 'tk-count-row' }, [
                el('span', {
                    className: 'tk-muted',
                    // "12/50 transactions" when a filter narrows the loaded transactions; just the count otherwise.
                    text: filters.month === 'all' && filters.status === 'all' && !activeCards.length
                        ? `${all.length} transaction${all.length === 1 ? '' : 's'}`
                        : `${matched.length}/${all.length} transaction${all.length === 1 ? '' : 's'}`,
                }),
                el('button', {
                    type: 'button',
                    className: 'tk-load-more',
                    onClick: () => {
                        const list = document.querySelector(`[${LIST_ATTR}]`);
                        if (list) requestPage(list);
                        updateLoadMore();
                    },
                }, ['Load more']),
            ]),
        ]));

        container.appendChild(el('div', { className: 'tk-row' }, [
            el('span', { className: 'tk-label', text: 'Period' }),
            chip('All', filters.month === 'all', () => setFilter({ month: 'all' })),
            chip('This month', filters.month === 'current', () => setFilter({ month: 'current' })),
            chip('Last month', filters.month === 'last', () => setFilter({ month: 'last' })),
        ]));

        container.appendChild(el('div', { className: 'tk-row' }, [
            el('span', { className: 'tk-label', text: 'Status' }),
            ...[['all', 'All'], ['pending', 'Pending'], ['refunded', 'Refunded']]
                .map(([value, label]) => chip(label, filters.status === value, () => setFilter({ status: value }))),
        ]));

        if (cards.length) {
            // Click picks one card; Cmd/Ctrl-click adds or removes a card from the selection. "All" clears it.
            const selected = activeCards;
            const cardRow = el('div', { className: 'tk-row' }, [
                el('span', { className: 'tk-label', text: 'Cards' }),
                chip('All', !selected.length, () => setFilter({ selectedCards: [] }),
                    money(totalOf(all.filter((t) => matches(t, { ignoreCard: true }))))),
            ]);
            cards.forEach((card) => {
                const active = selected.includes(card);
                const subtotal = totalOf(all.filter((t) => t.card === card && matches(t, { ignoreCard: true })));
                cardRow.appendChild(chip(card, active, (e) => {
                    let next;
                    if (e.metaKey || e.ctrlKey) next = active ? selected.filter((c) => c !== card) : [...selected, card];
                    else next = [card];
                    setFilter({ selectedCards: next });
                }, money(subtotal)));
            });
            container.appendChild(cardRow);
        }
    }

    function ensureRoot(amazonList) {
        let root = document.getElementById(ROOT_ID);
        if (!root) {
            root = el('div', { id: ROOT_ID }, [
                el('div', { className: 'tk-panel' }),
            ]);
        }
        if (amazonList.parentNode && root.nextSibling !== amazonList) {
            amazonList.parentNode.insertBefore(root, amazonList);
        }
        return root;
    }

    // Only the wallet title/tabs (an iframe), our filters and the list should show; see styles.css.
    function hideNonWalletUi() {
        document.documentElement.classList.add(WALLET_ONLY_CLASS);
        const giftLink = Array.from(document.querySelectorAll('#portalWidgetSection [data-testid="paragraph"] a'))
            .find((a) => /gift card activity/i.test(a.textContent));
        const giftRow = giftLink?.closest('[data-testid="paragraph"]')?.parentElement?.parentElement;
        if (giftRow && !giftRow.hasAttribute(CHROME_HIDDEN_ATTR)) giftRow.setAttribute(CHROME_HIDDEN_ATTR, '');
    }

    // Filter Amazon's own rows in place (non-matching rows are collapsed); only rows already loaded.
    function applyRowFilter(links, parsed) {
        let firstShown = null;
        links.forEach((link, i) => {
            const row = link.parentElement;
            if (!row) return;
            // Rows not parsed yet (still rendering) stay hidden briefly until they can be checked; a row in a
            // format we can't read is shown after that rather than lost.
            let hide;
            if (parsed[i]) hide = !matches(parsed[i]);
            else {
                if (!firstSeen.has(row)) {
                    firstSeen.set(row, Date.now());
                    setTimeout(schedule, UNPARSED_GRACE_MS + 50);
                }
                hide = Date.now() - firstSeen.get(row) < UNPARSED_GRACE_MS;
            }
            if (hide !== row.hasAttribute(ROW_ATTR)) row.toggleAttribute(ROW_ATTR, hide);
            if (hide === row.hasAttribute(SHOWN_ATTR)) row.toggleAttribute(SHOWN_ATTR, !hide);
            if (!hide && !firstShown) firstShown = row;
        });
        links.forEach((link) => {
            const row = link.parentElement;
            if (row && (row === firstShown) !== row.hasAttribute(FIRST_ATTR)) row.toggleAttribute(FIRST_ATTR, row === firstShown);
        });
    }

    // Amazon's list is its own scroll box (see styles.css); size it to end BOTTOM_GAP above the window
    // bottom so the page itself doesn't scroll.
    function fitList(list) {
        const listRect = list.getBoundingClientRect();
        const available = Math.max(200, Math.floor(window.innerHeight - (listRect.top + window.scrollY) - BOTTOM_GAP));
        // Shrink the card to its rows when they fit, so there's no
        // empty space below; otherwise fill the window and scroll.
        let rowsBottom = 0;
        amazonLinks().forEach((link) => {
            const row = link.parentElement;
            if (row && !row.hasAttribute(ROW_ATTR)) rowsBottom = Math.max(rowsBottom, row.getBoundingClientRect().bottom);
        });
        const content = rowsBottom ? rowsBottom - listRect.top + sc(list).scrollTop : 0;
        const needed = Math.ceil(content + CARD_PADDING);
        const height = `${Math.min(available, Math.max(120, needed))}px`;
        if (list.style.getPropertyValue('--tk-amzn-list-h') !== height) list.style.setProperty('--tk-amzn-list-h', height);
        document.documentElement.classList.add(FIT_CLASS);
    }

    // Amazon's infinite scroll fetches whenever its scroll box is near the end of its content, which hiding
    // rows would cause on every filter change. So the rows always carry a large bottom padding (Amazon
    // never sees the end) and the user's scrolling stops at the last shown row. Only scrolling further
    // there drops the padding for one page (see requestPage).
    // Amazon's own scroll view sits inside the list and shrinks to the list's height, so it (not the list) is
    // what scrolls. Use the innermost element between the rows and the list that overflows.
    function sc(list) {
        const cached = list.matches(`[${SCROLLER_ATTR}]`) ? list : list.querySelector(`[${SCROLLER_ATTR}]`);
        if (cached) return cached;
        const rowsEl = list.querySelector(`[${ROWS_ATTR}]`);
        let found = null;
        for (let node = rowsEl?.parentElement; node; node = node.parentElement) {
            if (node.scrollHeight > node.clientHeight + 1) { found = node; break; }
            if (node === list) break;
        }
        if (!found) return list;
        found.setAttribute(SCROLLER_ATTR, '');
        return found;
    }

    function scrollLimit(list) {
        const listRect = list.getBoundingClientRect();
        let bottom = 0;
        amazonLinks().forEach((link) => {
            const row = link.parentElement;
            if (row && !row.hasAttribute(ROW_ATTR)) bottom = Math.max(bottom, row.getBoundingClientRect().bottom);
        });
        if (!bottom) return 0;
        const s = sc(list);
        return Math.max(0, bottom - s.getBoundingClientRect().top + s.scrollTop + CARD_PADDING - s.clientHeight);
    }

    // Top of the first text in a row: anything above it inside the row is decoration (the divider).
    function textTop(row) {
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, {
            acceptNode: (t) => (t.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
        });
        const text = walker.nextNode();
        if (!text) return row.getBoundingClientRect().top;
        const range = document.createRange();
        range.selectNodeContents(text);
        return range.getBoundingClientRect().top;
    }

    // Amazon draws a line above each row: a border, or a thin element of its own, inside or outside the row
    // (above the first row too). Drop every line between the card top and the first shown row's text.
    function hideTopDividers(list, links) {
        list.querySelectorAll(`[${DIVIDER_ATTR}],[${BORDER_ATTR}]`).forEach((n) => {
            n.removeAttribute(DIVIDER_ATTR);
            n.removeAttribute(BORDER_ATTR);
        });
        const first = links.map((l) => l.parentElement).find((r) => r && !r.hasAttribute(ROW_ATTR));
        if (!first) return;
        const contentTop = textTop(first);
        const minWidth = list.clientWidth * 0.5;
        list.querySelectorAll('*').forEach((node) => {
            const r = node.getBoundingClientRect();
            if (r.width < minWidth || r.top > contentTop) return;
            const cs = getComputedStyle(node);
            if (parseFloat(cs.borderTopWidth) > 0 || (r.bottom <= contentTop && parseFloat(cs.borderBottomWidth) > 0)) {
                node.setAttribute(BORDER_ATTR, '');
            }
            // A textless thin bar entirely above the first text (a separator element).
            if (r.height > 0 && r.height <= 3 && r.bottom <= contentTop && !node.textContent.trim()) {
                node.setAttribute(DIVIDER_ATTR, '');
            }
        });
    }

    function clampScroll(list) {
        if (loadingAtCount >= 0) return;
        const limit = scrollLimit(list);
        if (sc(list).scrollTop > limit) sc(list).scrollTop = limit;
    }

    function scan() {
        scheduled = false;
        if (!isTransactionsPage()) {
            document.documentElement.classList.remove(WALLET_ONLY_CLASS, FIT_CLASS);
            document.getElementById(ROOT_ID)?.remove();
            return;
        }
        hideNonWalletUi();

        const links = amazonLinks();
        const parsed = links.map(parseRow);
        const knownCards = new Set(parsed.filter(Boolean).map((t) => t.card));
        activeCards = filters.selectedCards.filter((c) => knownCards.has(c));
        const amazonList = getAmazonList(links);
        if (!amazonList) return;
        if (!amazonList.hasAttribute(LIST_ATTR)) amazonList.setAttribute(LIST_ATTR, '');
        const rowsEl = links[0].parentElement?.parentElement;
        if (rowsEl && !rowsEl.hasAttribute(ROWS_ATTR)) rowsEl.setAttribute(ROWS_ATTR, '');
        const root = ensureRoot(amazonList);
        if (!topGapSet) equalizeTopGap(root);
        applyRowFilter(links, parsed);

        // The requested page arrived: put the padding back so Amazon stops there.
        const pageArrived = loadingAtCount >= 0 && links.length !== loadingAtCount;
        if (pageArrived) setLoading(false);
        const padded = loadingAtCount < 0;
        if (padded !== amazonList.hasAttribute(PADDED_ATTR)) amazonList.toggleAttribute(PADDED_ATTR, padded);

        // Changing filters starts the list from the top.
        const filterSig = JSON.stringify(filters);
        if (filterSig !== lastFilterSig) {
            if (lastFilterSig) sc(amazonList).scrollTop = 0;
            lastFilterSig = filterSig;
        }
        fitList(amazonList);
        clampScroll(amazonList);

        const all = parsed.filter(Boolean);
        const matched = all.filter((t) => matches(t));

        hideTopDividers(amazonList, links);
        const sig = JSON.stringify([filters, links.length, parsed.map((t) => t?.key)]);
        if (sig !== lastRenderSig || !root.querySelector('.tk-panel').firstChild) {
            lastRenderSig = sig;
            buildFilters(root.querySelector('.tk-panel'), all, matched);
        }
        updateSidebar();
    }

    // Make the gap between the wallet tabs and our filter card match CARD_GAP (the gap between cards).
    // The tabs live in a same-origin iframe with blank space below them, so measure the visible content.
    function equalizeTopGap(root) {
        const frame = document.getElementById('paymentTabsWidgetFrame');
        let doc = null;
        try { doc = frame?.contentDocument; } catch (_) { /* cross-origin: leave as is */ }
        if (!frame || !doc?.body) return;
        let contentBottom = 0;
        doc.body.querySelectorAll('*').forEach((node) => {
            const r = node.getBoundingClientRect();
            if (!r.width || !r.height) return;
            const cs = doc.defaultView.getComputedStyle(node);
            if (cs.visibility === 'hidden') return;
            // Leaves and bordered boxes (the tab underline); skip padded containers that overshoot.
            if (node.childElementCount === 0 || parseFloat(cs.borderBottomWidth) > 0) {
                contentBottom = Math.max(contentBottom, r.bottom);
            }
        });
        if (!contentBottom) return;
        const gap = root.getBoundingClientRect().top - (frame.getBoundingClientRect().top + contentBottom);
        if (gap < -100 || gap > 400) return;
        const current = parseFloat(root.style.marginTop) || 0;
        const next = current + (CARD_GAP - gap);
        if (Math.abs(next - current) > 1) root.style.marginTop = `${next}px`;
        else topGapSet = true;
    }

    // Pin the filter card to the left of the list while it scrolls. position:fixed rather than sticky
    // because Amazon's wrappers may clip or scroll, which breaks sticky.
    function updateSidebar() {
        const root = document.getElementById(ROOT_ID);
        const list = document.querySelector(`[${LIST_ATTR}]`);
        const panel = root?.querySelector('.tk-panel');
        if (!panel || !list) return;
        const listRect = list.getBoundingClientRect();
        panel.style.left = `${listRect.left - SIDEBAR_WIDTH - CARD_GAP}px`;
        panel.style.width = `${SIDEBAR_WIDTH}px`;
        panel.style.top = `${Math.max(CARD_GAP, root.getBoundingClientRect().bottom)}px`;
        updateLoadMore();
    }

    // Load more (beside the count) fetches one page; it spins while loading and goes away once Amazon has
    // nothing older.
    function updateLoadMore() {
        const button = document.querySelector(`#${ROOT_ID} .tk-load-more`);
        if (!button) return;
        const loading = loadingAtCount >= 0;
        button.hidden = !loading && amazonLinks().length === exhaustedAtCount;
        button.disabled = loading;
        button.classList.toggle('tk-loading', loading);
    }

    function schedule() {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(scan);
    }

    // While a page is requested: padding off (Amazon sees the end and fetches); the Load more button spins.
    // Ends when rows arrive, or after a timeout (Amazon has nothing more).
    function setLoading(on) {
        clearTimeout(loadingTimer);
        loadingAtCount = on ? amazonLinks().length : -1;
        updateLoadMore();
        if (on) {
            loadingTimer = setTimeout(() => {
                // Nothing arrived. Twice in a row at the same count means Amazon has nothing older.
                if (timeoutsAtCount.count === loadingAtCount) timeoutsAtCount.n += 1;
                else timeoutsAtCount = { count: loadingAtCount, n: 1 };
                if (timeoutsAtCount.n >= 2) exhaustedAtCount = loadingAtCount;
                setLoading(false);
                schedule();
            }, LOADING_TIMEOUT_MS);
        }
    }

    // Load more was clicked: let Amazon load one more page.
    function requestPage(list) {
        if (loadingAtCount >= 0 || amazonLinks().length === exhaustedAtCount) return;
        setLoading(true);
        // Amazon's list asks for the next page only once per content height. Hidden rows take no height, so
        // after a page with no matching rows the height would repeat and it wouldn't ask again; a small,
        // different bottom padding on each request keeps it unique.
        requestSeq += 1;
        list.querySelector(`[${ROWS_ATTR}]`)?.style.setProperty('--tk-amzn-load-pad', `${1 + (requestSeq % 97)}px`);
        list.removeAttribute(PADDED_ATTR);
        // Amazon only fetches once its list is actually scrolled to the end, so scroll there once the shorter
        // content is laid out (and again shortly after, in case it was still settling). When the page arrives
        // the padding returns and the scroll stops at the last shown row, so the new rows are in view.
        const toEnd = () => {
            if (loadingAtCount < 0) return;
            const s = sc(list);
            s.scrollTop = s.scrollHeight;
            s.dispatchEvent(new Event('scroll'));
        };
        requestAnimationFrame(toEnd);
        setTimeout(toEnd, 150);
        setTimeout(toEnd, 500);
    }

    const style = document.createElement('style');
    // Rows Amazon adds start hidden (no SHOWN_ATTR yet), so non-matching ones never flash before scan runs.
    // Hidden rows are collapsed to zero height rather than display:none. Amazon's list measures each row's
    // position to decide which rows to keep rendered; a display:none row measures as garbage, which made it
    // drop real rows (e.g. the newest ones) from the page. A zero-height row still has a sane position.
    const COLLAPSED = `flex: none !important; height: 0 !important; min-height: 0 !important; max-height: 0 !important;
        margin: 0 !important; padding: 0 !important; border: 0 !important; overflow: hidden !important;
        visibility: hidden !important;`;
    style.textContent = `[${ROW_ATTR}] { ${COLLAPSED} }
    [${ROWS_ATTR}] > :has(> ${LINK_SELECTOR}):not([${SHOWN_ATTR}]) { ${COLLAPSED} }
    [${FIRST_ATTR}], [${FIRST_ATTR}] * { border-top-width: 0 !important; }
    [${BORDER_ATTR}] { border-top-width: 0 !important; border-bottom-width: 0 !important; }
    [${DIVIDER_ATTR}] { visibility: hidden !important; }
    [${SCROLLER_ATTR}] { overflow-y: hidden !important; scrollbar-width: none; }`;
    (document.head || document.documentElement).appendChild(style);

    const listFrom = (target) => (target?.nodeType === 1 ? target.closest(`[${LIST_ATTR}]`) : null);

    // The list can't scroll natively (overflow: hidden); every scroll is done here, so it never goes past the
    // last shown row. Chrome often won't let a page cancel trackpad scrolling once it has started, so capping
    // native scrolling isn't reliable. Scrolling never loads more; only the Load more button does.
    function scrollListBy(list, delta) {
        const s = sc(list);
        if (!delta) return;
        if (delta < 0) {
            s.scrollTop = Math.max(0, s.scrollTop + delta);
            return;
        }
        if (loadingAtCount >= 0) {
            // Padding is off while loading, so the browser caps this at the real content.
            s.scrollTop += delta;
            return;
        }
        s.scrollTop = Math.min(scrollLimit(list), s.scrollTop + delta);
    }

    document.addEventListener('wheel', (e) => {
        const list = listFrom(e.target);
        if (!list) return;
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? sc(list).clientHeight : 1;
        scrollListBy(list, e.deltaY * unit);
    }, { capture: true, passive: false });

    let touchY = 0;
    document.addEventListener('touchstart', (e) => { touchY = e.touches[0]?.clientY || 0; }, { capture: true, passive: true });
    document.addEventListener('touchmove', (e) => {
        const list = listFrom(e.target);
        if (!list) return;
        const y = e.touches[0]?.clientY || 0;
        const delta = touchY - y;
        touchY = y;
        if (e.cancelable) e.preventDefault();
        scrollListBy(list, delta);
    }, { capture: true, passive: false });

    // Keyboard scrolling inside the list (or with nothing focused).
    document.addEventListener('keydown', (e) => {
        const list = listFrom(e.target) || (document.activeElement === document.body ? document.querySelector(`[${LIST_ATTR}]`) : null);
        if (!list || e.metaKey || e.ctrlKey || e.altKey) return;
        if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target?.tagName || '')) return;
        const page = sc(list).clientHeight * 0.9;
        const deltas = {
            ArrowDown: 40, ArrowUp: -40, PageDown: page, PageUp: -page,
            ' ': e.shiftKey ? -page : page, Home: -sc(list).scrollTop, End: 1e7,
        };
        if (!(e.key in deltas)) return;
        e.preventDefault();
        scrollListBy(list, deltas[e.key]);
    }, { capture: true });

    document.addEventListener('scroll', (e) => {
        // The page itself never scrolls here (only the list); undo anything that scrolls it, e.g. focus.
        if ((e.target === document || e.target === document.documentElement)
            && document.documentElement.classList.contains(FIT_CLASS) && (window.scrollX || window.scrollY)) {
            window.scrollTo(0, 0);
        }
        updateSidebar();
        const list = e.target?.nodeType === 1 && e.target.hasAttribute(SCROLLER_ATTR) ? e.target.closest(`[${LIST_ATTR}]`) : null;
        if (!list || !isTransactionsPage()) return;
        clampScroll(list);
    }, { capture: true, passive: true });
    window.addEventListener('resize', () => {
        topGapSet = false;
        updateSidebar();
        schedule();
    }, { passive: true });

    new MutationObserver((records) => {
        if (records.every((r) => isOurs(r.target.nodeType === 1 ? r.target : r.target.parentElement || r.target))) return;
        // A requested page arrived: put the padding back right away (not on the next frame), so Amazon sees no
        // list end and stops at exactly one page.
        if (loadingAtCount >= 0 && amazonLinks().length !== loadingAtCount) {
            document.querySelector(`[${LIST_ATTR}]`)?.setAttribute(PADDED_ATTR, '');
        }
        schedule();
    }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    schedule();
})();
