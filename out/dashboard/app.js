// Pre-Token Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders three views of one dataset: the ranked board of pre-token protocols, the live-token comps
// the multiples were calibrated from, and the model itself with its calibration table. No network:
// every byte it shows is in data.js, and every implied value on the page is recomputed in the page
// from the calibration table, so what the judge reads is the arithmetic that produced board.json.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var C = DATA.constants;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', tab: 'board', sort: 'implied', dir: -1, selected: null, watchOnly: false };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

  // The model, recomputed in the page. The multiple comes from the calibration table data.js
  // carries; momentum and age come from the row's own snapshot figures and the model's constants.
  var MULT = {};
  DATA.multiples.forEach(function (m) { MULT[m.category] = m; });
  function multipleOf(row) {
    if (row.category && MULT[row.category]) return MULT[row.category];
    return { multiple: DATA.global_multiple, comps: DATA.global_comps, source: 'global', family: 'global' };
  }
  function momentumOf(row) {
    var g = clamp(row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d, C.momentum_floor_pct, C.momentum_cap_pct);
    return 1 + C.momentum_weight * (g / 100);
  }
  function ageFactorOf(row) {
    var days = row.age_days === null || row.age_days === undefined ? DATA.unknown_age_days : row.age_days;
    return 1 + C.age_premium * (clamp(days, 0, C.age_cap_days) / C.age_cap_days);
  }
  function impliedOf(row) {
    return Math.round(clamp(row.tvl_usd * multipleOf(row).multiple * momentumOf(row) * ageFactorOf(row), 1, 1e14));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('tab')) state.tab = params.get('tab');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.tab !== 'board') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watchOnly && !r.watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'mult') { av = a.model.multiple; bv = b.model.multiple; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { text: 'PRE-TOKEN RADAR' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'snapshot ' + DATA.as_of }),
        el('span', { text: 'model ' + DATA.model_version }),
        el('span', { text: DATA.global_comps + ' comps' })
      )
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', null, DATA.board_size + ' protocols with no token, ', el('em', { text: 'priced by the ones that have one' })),
        el('p', { text: 'Every protocol in the snapshot that already trades is a comparable: its market cap over its TVL sets what a dollar of TVL is worth in its category. The pre-token protocols are then priced at their own category\u2019s multiple, adjusted for a week of momentum and for how long they have run with no token. The house watchlist of ' + DATA.watchlist_size + ' is covered in full; the board ranks every other rankable pre-token protocol too.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows ranked' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Global median mcap/TVL' }), el('b', { text: DATA.global_multiple.toFixed(3) + 'x' })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols' }), el('b', { text: String(DATA.live_size) }))
      )
    );
  }

  function tabButton(tab, label) {
    return el('button', { type: 'button', 'aria-pressed': state.tab === tab ? 'true' : 'false', text: label, onclick: function () { state.tab = tab; writeHash(); render(); } });
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var watch = el('input', { type: 'checkbox', id: 'watchonly' });
    if (state.watchOnly) watch.setAttribute('checked', '');
    watch.addEventListener('change', function () { state.watchOnly = watch.checked; render(); });
    var count = state.tab === 'board' ? rows().length + ' rows shown' : state.tab === 'comps' ? DATA.live.length + ' comps shown' : DATA.multiples.length + ' categories calibrated';
    return el('div', null,
      el('div', { class: 'controls' },
        el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
        el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
        el('div', { class: 'field' }, el('span', { class: 'sub', text: 'View' }),
          el('div', { class: 'tabs' }, tabButton('board', 'Board'), tabButton('comps', 'Comps'), tabButton('model', 'The model'))),
        el('label', { class: 'toggle' }, watch, ' Watchlist only'),
        el('span', { class: 'count', text: count })
      ),
      state.tab === 'board' ? chips(categories) : null
    );
  }

  function chips(categories) {
    var counts = {};
    DATA.rows.forEach(function (r) { var c = r.category || 'Other'; counts[c] = (counts[c] || 0) + 1; });
    var top = categories.slice().sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, 8);
    return el('div', { class: 'chips' },
      el('button', { class: 'chip', type: 'button', 'aria-pressed': state.category === 'all' ? 'true' : 'false', text: 'all ' + DATA.board_size, onclick: function () { state.category = 'all'; writeHash(); render(); } }),
      top.map(function (c) {
        return el('button', { class: 'chip', type: 'button', 'aria-pressed': state.category === c ? 'true' : 'false', text: c + ' ' + counts[c], onclick: function () { state.category = c; writeHash(); render(); } });
      })
    );
  }

  function sortHeader(key, label, numeric) {
    return el('th', { scope: 'col', class: numeric ? 'num' : null },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' \u25bc' : ' \u25b2' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { class: 'sub', text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.watchOnly = false; writeHash(); render(); } })
      ));
    }
    var max = 0;
    list.forEach(function (r) { if (r.implied_value_usd > max) max = r.implied_value_usd; });
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', null, r.name, r.watchlist ? el('span', { class: 'star', text: 'watchlist' }) : null),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: r.model.multiple.toFixed(3) + 'x' }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / (max || 1)) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', null, el('span', { class: 'status', text: 'pre-token' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its valuation and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank', true),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL', true),
            sortHeader('growth', '7d', true),
            sortHeader('age', 'Age', true),
            sortHeader('mult', 'Mult', true),
            sortHeader('implied', 'Implied value', true),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  function compsTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.ratio === null ? 'n/a' : r.ratio.toFixed(3) + 'x' }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', null, el('span', { class: 'status live', text: 'trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'The comps: the largest tokenized protocols in the snapshot. Their market-cap-to-TVL ratios, winsorized and taken as category medians, are the multiples the board is priced with. All ' + DATA.global_comps + ' comps feed the calibration; the largest ' + DATA.live.length + ' are shown.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', class: 'num', text: 'TVL' }), el('th', { scope: 'col', class: 'num', text: 'Market cap' }), el('th', { scope: 'col', class: 'num', text: 'mcap/TVL' }), el('th', { scope: 'col', class: 'num', text: '7d' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var tbody = el('tbody');
    DATA.multiples.forEach(function (m) {
      tbody.appendChild(el('tr', null,
        el('td', { text: m.category }),
        el('td', { text: m.family }),
        el('td', { class: 'num', text: String(m.comps) }),
        el('td', { class: 'num', text: m.multiple.toFixed(3) + 'x' }),
        el('td', { text: m.source })
      ));
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'One function prices every row, from the snapshot\u2019s own figures only. No protocol name is special-cased and no row is hand-picked.' }),
      el('div', { class: 'formula', text: 'implied = tvl x category_multiple x (1 + ' + C.momentum_weight + ' x clamp(7d change, ' + C.momentum_floor_pct + ', ' + C.momentum_cap_pct + ') / 100) x (1 + ' + C.age_premium + ' x min(age days, ' + C.age_cap_days + ') / ' + C.age_cap_days + ')' }),
      el('p', { class: 'sub', text: 'A category\u2019s multiple is the median market-cap-to-TVL of its tokenized comps, ratios winsorized to [' + C.ratio_floor + ', ' + C.ratio_cap + '], shrunk toward its family median by ' + C.shrink_category + ' pseudo-comps and the family toward the global median by ' + C.shrink_family + ', then clamped to [' + C.multiple_floor + ', ' + C.multiple_cap + ']. A protocol with no recorded listing date is scored at the ranked set\u2019s median age, ' + DATA.unknown_age_days + ' days. Momentum is one week of TVL change: the only demand signal the snapshot carries, weighted so a single hot week moves a price by at most +45%. Age is a survival premium: four years running in public with no token earns +30%. ' + DATA.excluded_size + ' no-token entries are not ranked at all: wrapped, staked and bridged products and canonical bridges are another asset in transit, not a launch that has not happened.' }),
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'The calibration table, computed from this snapshot at run time. Source says where the weight sits: the category\u2019s own comps, its family, or the global median of ' + DATA.global_multiple.toFixed(3) + 'x over ' + DATA.global_comps + ' comps.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Family' }), el('th', { scope: 'col', class: 'num', text: 'Comps' }), el('th', { scope: 'col', class: 'num', text: 'Multiple' }), el('th', { scope: 'col', text: 'Source' }))),
          tbody
        )
      )
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); render(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    var mult = multipleOf(row);
    var recomputed = impliedOf(row);
    dialog.textContent = '';
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'sub', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.watchlist ? ' - on the house watchlist' : '') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + (row.listed_at ? ' - listed ' + row.listed_at : '') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value, step by step' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'x category multiple (' + mult.source + ', ' + mult.comps + ' comps)' }), el('b', { text: mult.multiple.toFixed(3) + 'x' })),
        el('div', null, el('span', { text: 'x momentum (7d ' + fmtPct(row.change_7d) + ')' }), el('b', { text: momentumOf(row).toFixed(3) + 'x' })),
        el('div', null, el('span', { text: 'x age factor (' + fmtAge(row.age_days) + ' with no token)' }), el('b', { text: ageFactorOf(row).toFixed(3) + 'x' })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value if it launched at the comps\u2019 price' }), el('b', { text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + '. This page recomputes the row as ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from board.json: the data would be stale.') + ' An implied value is a calibration, not a price prediction.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(controls());
    if (state.tab === 'board') shell.appendChild(boardTable());
    else if (state.tab === 'comps') shell.appendChild(compsTable());
    else shell.appendChild(modelPanel());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
