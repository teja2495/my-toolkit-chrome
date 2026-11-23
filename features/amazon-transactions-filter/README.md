# Amazon Transactions Filter

Adds filters to `amazon.com/cpe/yourpayments/transactions`.

- **Period:** All / This month (default) / Last month
- **Status:** All / Pending / Refunded
- **Cards:** All, then one chip per card with subtotals. Click picks one card; Cmd/Ctrl-click selects several

How it works:

1. Amazon's own list is filtered in place (non-matching rows are collapsed to zero height) and turned into
   its own rounded scroll box that fills the window; the page itself doesn't scroll. Filters and
   totals only cover transactions already loaded.
2. Nothing loads on its own: the rows carry a large bottom padding so Amazon never sees the list end
   (otherwise hiding rows on a filter change would make it fetch), and scrolling stops at the last shown
   row (the list's native scrolling is off; wheel, touch and keys scroll it from the script). The
   **Load more** button beside the transaction count drops the padding until Amazon's next page
   arrives (one page per click); the button spins meanwhile. Amazon only fetches once its list is scrolled to the end, so the list
   scrolls there; new rows are appended below and end up in view.
3. The filter card sits in a left sidebar, pinned beside the list. Changing a filter scrolls the
   list back to the top.

On the transactions page, Amazon's site header, footer, "Recently viewed" strip and the
gift-card activity line are hidden, leaving the wallet title/tabs, filters and list.

Declined transactions are left out of totals. In the Refunded view the total is the
refunded amount. All filters are remembered in `chrome.storage.local` under `amazonTransactions.filters`.

Relies on Amazon's `data-testid` attributes (`transaction-link`, `method-details-name`,
`method-details-number`, `text`) and on the list sitting four levels above each row link.
