/* =========================================================================
   Билетный виджет — Театр Ульгэр
   Самодостаточный модуль. Монтируется в <div id="ticket-widget">
   с data-* атрибутами (см. README).

   Если data-api не задан или содержит плейсхолдер — виджет работает в
   demo-режиме на localStorage (для отладки внешнего вида в Тильде до
   подключения бэкенда).
   ========================================================================= */

(function () {
  'use strict';

  // ===== Конфиг ============================================================
  var CONFIG = {
    POLL_INTERVAL_MS: 5000,
    MAX_SEATS: 6,
    RESERVE_MINUTES: 10,
    DEMO_PAID_FRACTION: 0.07, // в демо-режиме помечаем ~7% мест как занятые
  };

  var ZONES = {
    parter:       { label: 'Партер',        price: 1000, prefix: 'P' },
    amphitheater: { label: 'Амфитеатр',     price: 800,  prefix: 'A' },
    last_row:     { label: 'Последний ряд', price: 600,  prefix: 'L' }
  };

  // ===== Раскладка зала ====================================================
  function descRange(from, to) {
    var arr = [];
    for (var i = from; i >= to; i--) arr.push(i);
    return arr;
  }

  var HALL_ROWS = [
    // Партер (1–8) — 1000 ₽
    { zone: 'parter',       row: 1,  sections: [descRange(20, 1)] },
    { zone: 'parter',       row: 2,  sections: [descRange(22, 1)] },
    { zone: 'parter',       row: 3,  sections: [descRange(23, 1)] },
    { zone: 'parter',       row: 4,  sections: [descRange(24, 1)] },
    { zone: 'parter',       row: 5,  sections: [descRange(25, 1)] },
    { zone: 'parter',       row: 6,  sections: [descRange(25, 1)] },
    { zone: 'parter',       row: 7,  sections: [descRange(25, 1)] },
    { zone: 'parter',       row: 8,  sections: [descRange(16, 14), descRange(13, 10), descRange(9, 1)] },

    // Амфитеатр (9–17) — 800 ₽
    { zone: 'amphitheater', row: 9,  sections: [[],                  descRange(21, 6), []] },
    { zone: 'amphitheater', row: 10, sections: [descRange(26, 22),   descRange(21, 6), descRange(5, 1)] },
    { zone: 'amphitheater', row: 11, sections: [descRange(26, 22),   descRange(21, 6), descRange(5, 1)] },
    { zone: 'amphitheater', row: 12, sections: [descRange(26, 22),   descRange(21, 6), descRange(5, 1)] },
    { zone: 'amphitheater', row: 13, sections: [descRange(26, 22),   descRange(21, 6), descRange(5, 1)] },
    { zone: 'amphitheater', row: 14, sections: [descRange(26, 22),   descRange(21, 6), descRange(5, 1)] },
    { zone: 'amphitheater', row: 15, sections: [descRange(26, 22),   descRange(21, 6), descRange(5, 1)] },
    { zone: 'amphitheater', row: 16, sections: [descRange(26, 22),   descRange(21, 6), descRange(5, 1)] },
    { zone: 'amphitheater', row: 17, sections: [descRange(10, 6),    [],               descRange(5, 1)] },

    // Последний ряд (18) — 600 ₽
    { zone: 'last_row',     row: 18, sections: [descRange(8, 5),     [],               descRange(4, 1)] }
  ];

  function seatId(zone, row, seat) {
    return ZONES[zone].prefix + '-' + row + '-' + seat;
  }

  // ===== Конкретный экземпляр виджета =====================================
  function TicketWidget(root) {
    this.root = root;
    this.cfg = this.readDataAttrs();
    this.state = {
      seats: {},          // seatId -> { status, orderId?, reservedUntil? }
      selected: [],       // [seatId, ...]
      polling: null,
      loading: true,
      demoMode: this.isDemoMode(),
    };
    this.elements = {};
    this.init();
  }

  TicketWidget.prototype.readDataAttrs = function () {
    var d = this.root.dataset;
    return {
      eventId:        d.eventId        || 'evt_volshebnyy_shater',
      eventTitle:     d.eventTitle     || 'Волшебный шатер',
      eventDatetime:  d.eventDatetime  || '2026-05-20T20:00',
      api:            d.api            || '',
      emailjsPublic:  d.emailjsPublic  || '',
      emailjsService: d.emailjsService || '',
      emailjsTemplate:d.emailjsTemplate|| '',
      organizer:      d.organizer      || 'Театр Ульгэр',
      organizerEmail: d.organizerEmail || 'vlagunko@gmail.com',
    };
  };

  TicketWidget.prototype.isDemoMode = function () {
    var api = this.cfg.api || '';
    return !api || api.indexOf('YOUR_APPS_SCRIPT_URL') >= 0 || api === 'demo';
  };

  TicketWidget.prototype.init = function () {
    this.root.classList.add('tw-root');
    this.render();
    this.fetchSeats().then((function () {
      this.state.loading = false;
      this.renderSeats();
      this.startPolling();
    }).bind(this)).catch((function (err) {
      console.error('[TicketWidget] init error', err);
      this.state.loading = false;
      this.showError('Сервис временно недоступен. Попробуйте обновить страницу через минуту.');
    }).bind(this));
  };

  // ===== Рендер ============================================================
  TicketWidget.prototype.render = function () {
    var dt = formatRussianDateTime(this.cfg.eventDatetime);
    var demoBanner = this.state.demoMode
      ? '<div class="tw-state-banner tw-state-banner--demo">Демо-режим: API не настроен, места хранятся локально в браузере. Подключите Apps Script через data-api, чтобы заработала настоящая бронь.</div>'
      : '';

    this.root.innerHTML =
      '<div class="tw-header">' +
        '<div class="tw-event-title">' + escapeHtml(this.cfg.eventTitle) + '</div>' +
        '<div class="tw-event-datetime">' + escapeHtml(dt) + '</div>' +
      '</div>' +
      demoBanner +
      '<div class="tw-state-banner tw-state-banner--error tw-hidden" data-role="error"></div>' +
      '<div class="tw-legend">' +
        '<span class="tw-legend-item"><span class="tw-legend-swatch"></span>Свободно</span>' +
        '<span class="tw-legend-item"><span class="tw-legend-swatch tw-legend-swatch--selected"></span>Выбрано</span>' +
        '<span class="tw-legend-item"><span class="tw-legend-swatch tw-legend-swatch--paid"></span>Занято</span>' +
        '<span class="tw-legend-prices">Партер 1000 ₽ · Амфитеатр 800 ₽ · Последний ряд 600 ₽</span>' +
      '</div>' +
      '<div class="tw-scroll-hint">← листайте схему →</div>' +
      '<div class="tw-scroll-wrap">' +
        '<div class="tw-hall" data-role="hall">' +
          '<div class="tw-loading">Загружаем места…</div>' +
        '</div>' +
      '</div>' +
      '<div class="tw-summary">' +
        '<div class="tw-summary-list" data-role="summary-list">' +
          '<div class="tw-summary-empty">Выберите от 1 до 6 мест на схеме</div>' +
        '</div>' +
        '<div class="tw-summary-right">' +
          '<div class="tw-total" data-role="total"><small>Итого:</small> 0 ₽</div>' +
          '<button class="tw-pay-btn" data-role="pay-btn" disabled>Оплатить билеты</button>' +
        '</div>' +
      '</div>';

    this.elements.hall = this.root.querySelector('[data-role="hall"]');
    this.elements.summaryList = this.root.querySelector('[data-role="summary-list"]');
    this.elements.total = this.root.querySelector('[data-role="total"]');
    this.elements.payBtn = this.root.querySelector('[data-role="pay-btn"]');
    this.elements.errorBanner = this.root.querySelector('[data-role="error"]');

    this.elements.payBtn.addEventListener('click', this.openModal.bind(this));

    // подсказка о скролле скрывается после первого скролла
    var scrollWrap = this.root.querySelector('.tw-scroll-wrap');
    var hint = this.root.querySelector('.tw-scroll-hint');
    var hideHint = function () {
      hint.style.display = 'none';
      scrollWrap.removeEventListener('scroll', hideHint);
    };
    scrollWrap.addEventListener('scroll', hideHint, { once: true });
  };

  TicketWidget.prototype.renderSeats = function () {
    var html = '';
    var lastZone = null;

    for (var i = 0; i < HALL_ROWS.length; i++) {
      var rowData = HALL_ROWS[i];

      if (rowData.zone !== lastZone) {
        if (rowData.zone === 'parter') {
          html += '<div class="tw-stage">Сцена</div>';
        }
        if (rowData.zone === 'parter') {
          html += '<div class="tw-zone-title">Партер</div>';
        } else if (rowData.zone === 'amphitheater') {
          html += '<div class="tw-zone-title">Амфитеатр</div>';
        }
        // last_row подверстаем без отдельного заголовка — он визуально продолжает амфитеатр
        lastZone = rowData.zone;
      }

      html += this.renderRow(rowData);
    }

    this.elements.hall.innerHTML = html;

    // навешиваем клики
    var seats = this.elements.hall.querySelectorAll('.tw-seat');
    for (var j = 0; j < seats.length; j++) {
      seats[j].addEventListener('click', this.onSeatClick.bind(this));
    }
  };

  TicketWidget.prototype.renderRow = function (rowData) {
    var zone = rowData.zone;
    var row = rowData.row;
    var isParter = zone === 'parter';
    var rowClass = isParter ? 'tw-row tw-row--parter' : 'tw-row tw-row--amph';
    var html = '<div class="' + rowClass + '" data-row="' + row + '">';

    html += '<span class="tw-row-label tw-row-label--left">' + row + '</span>';

    if (isParter) {
      // одна или три секции, без фиксированных ширин
      for (var s = 0; s < rowData.sections.length; s++) {
        html += '<div class="tw-section">';
        html += this.renderSeats_(zone, row, rowData.sections[s]);
        html += '</div>';
      }
    } else {
      // три фиксированные секции: левое крыло, центр, правое крыло
      var left   = rowData.sections[0];
      var center = rowData.sections[1];
      var right  = rowData.sections[2];

      html += '<div class="tw-wing tw-wing--left">' + this.renderSeats_(zone, row, left) + '</div>';
      html += '<div class="tw-aisle"></div>';
      html += '<div class="tw-center">' + this.renderSeats_(zone, row, center) + '</div>';
      html += '<div class="tw-aisle"></div>';
      html += '<div class="tw-wing tw-wing--right">' + this.renderSeats_(zone, row, right) + '</div>';
    }

    html += '<span class="tw-row-label tw-row-label--right">' + row + '</span>';
    html += '</div>';
    return html;
  };

  TicketWidget.prototype.renderSeats_ = function (zone, row, seatNumbers) {
    if (!seatNumbers || !seatNumbers.length) return '';
    var html = '';
    for (var i = 0; i < seatNumbers.length; i++) {
      var seat = seatNumbers[i];
      var id = seatId(zone, row, seat);
      var seatState = this.state.seats[id];
      var status = seatState ? seatState.status : 'free';
      var classes = 'tw-seat';
      var isSelected = this.state.selected.indexOf(id) >= 0;
      if (isSelected) classes += ' tw-seat--selected';
      else if (status === 'paid') classes += ' tw-seat--paid';
      else if (status === 'reserved') classes += ' tw-seat--reserved';

      var tooltip = ZONES[zone].label + ' · Ряд ' + row + ', место ' + seat + ' · ' + ZONES[zone].price + ' ₽';
      var label = isSelected ? seat : '';
      html += '<button class="' + classes + '" data-seat-id="' + id + '" data-tooltip="' + escapeAttr(tooltip) + '" type="button">' + label + '</button>';
    }
    return html;
  };

  // ===== Логика выбора =====================================================
  TicketWidget.prototype.onSeatClick = function (e) {
    var btn = e.currentTarget;
    var id = btn.getAttribute('data-seat-id');
    var seatState = this.state.seats[id];
    var status = seatState ? seatState.status : 'free';

    if (status === 'paid' || status === 'reserved') return;

    var idx = this.state.selected.indexOf(id);
    if (idx >= 0) {
      this.state.selected.splice(idx, 1);
    } else {
      if (this.state.selected.length >= CONFIG.MAX_SEATS) {
        this.showToast('Можно выбрать не больше ' + CONFIG.MAX_SEATS + ' мест');
        return;
      }
      this.state.selected.push(id);
    }
    this.refreshSeatVisuals();
    this.refreshSummary();
  };

  TicketWidget.prototype.refreshSeatVisuals = function () {
    var seats = this.elements.hall.querySelectorAll('.tw-seat');
    for (var i = 0; i < seats.length; i++) {
      var el = seats[i];
      var id = el.getAttribute('data-seat-id');
      var seatState = this.state.seats[id];
      var status = seatState ? seatState.status : 'free';
      var isSelected = this.state.selected.indexOf(id) >= 0;

      el.classList.remove('tw-seat--selected', 'tw-seat--paid', 'tw-seat--reserved');
      if (isSelected) {
        el.classList.add('tw-seat--selected');
        el.textContent = parseSeatNumber(id);
      } else {
        el.textContent = '';
        if (status === 'paid') el.classList.add('tw-seat--paid');
        else if (status === 'reserved') el.classList.add('tw-seat--reserved');
      }
    }
  };

  TicketWidget.prototype.refreshSummary = function () {
    var list = this.elements.summaryList;
    if (!this.state.selected.length) {
      list.innerHTML = '<div class="tw-summary-empty">Выберите от 1 до 6 мест на схеме</div>';
      this.elements.total.innerHTML = '<small>Итого:</small> 0 ₽';
      this.elements.payBtn.disabled = true;
      return;
    }

    var html = '';
    var total = 0;
    for (var i = 0; i < this.state.selected.length; i++) {
      var id = this.state.selected[i];
      var info = this.seatInfo(id);
      total += info.price;
      html += '<div class="tw-summary-line"><span>' + escapeHtml(info.label) + '</span><span>' + info.price + ' ₽</span></div>';
    }
    list.innerHTML = html;
    this.elements.total.innerHTML = '<small>Итого:</small> ' + this.state.selected.length + ' ' + pluralSeats(this.state.selected.length) + ' · ' + total + ' ₽';
    this.elements.payBtn.disabled = false;
  };

  TicketWidget.prototype.seatInfo = function (id) {
    // id = "P-1-5" / "A-10-22" / "L-18-3"
    var parts = id.split('-');
    var prefix = parts[0];
    var row = parseInt(parts[1], 10);
    var seat = parseInt(parts[2], 10);
    var zone = prefix === 'P' ? 'parter' : prefix === 'A' ? 'amphitheater' : 'last_row';
    var price = ZONES[zone].price;
    var label = ZONES[zone].label + ' · Ряд ' + row + ', место ' + seat;
    return { zone: zone, row: row, seat: seat, price: price, label: label };
  };

  // ===== Опрос состояния мест ==============================================
  TicketWidget.prototype.startPolling = function () {
    var self = this;
    this.state.polling = setInterval(function () {
      self.fetchSeats().then(function () {
        self.dropConflicts();
        self.refreshSeatVisuals();
        self.refreshSummary();
      }).catch(function (err) {
        console.warn('[TicketWidget] poll error', err);
      });
    }, CONFIG.POLL_INTERVAL_MS);
  };

  TicketWidget.prototype.stopPolling = function () {
    if (this.state.polling) {
      clearInterval(this.state.polling);
      this.state.polling = null;
    }
  };

  TicketWidget.prototype.dropConflicts = function () {
    var dropped = [];
    var kept = [];
    for (var i = 0; i < this.state.selected.length; i++) {
      var id = this.state.selected[i];
      var s = this.state.seats[id];
      if (s && (s.status === 'paid' || s.status === 'reserved')) {
        dropped.push(id);
      } else {
        kept.push(id);
      }
    }
    if (dropped.length) {
      this.state.selected = kept;
      this.showToast(dropped.length === 1
        ? 'Кто-то выбрал место первым'
        : 'Часть выбранных мест заняли другие');
    }
  };

  // ===== Сеть / backend ====================================================
  TicketWidget.prototype.fetchSeats = function () {
    if (this.state.demoMode) {
      return this.demoFetchSeats();
    }
    var url = this.cfg.api + '?action=getSeats&eventId=' + encodeURIComponent(this.cfg.eventId);
    return fetch(url)
      .then(function (r) { return r.json(); })
      .then((function (data) {
        if (!Array.isArray(data)) throw new Error('Bad response');
        var map = {};
        for (var i = 0; i < data.length; i++) {
          var row = data[i];
          map[row.seatId] = {
            status: row.status,
            orderId: row.orderId || null,
            reservedUntil: row.reservedUntil || null
          };
        }
        this.state.seats = map;
      }).bind(this));
  };

  TicketWidget.prototype.reserveSeats = function (formData) {
    if (this.state.demoMode) {
      return this.demoReserve(formData);
    }
    return fetch(this.cfg.api, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // обходим preflight
      body: JSON.stringify({
        action: 'reserve',
        eventId: this.cfg.eventId,
        seats: this.state.selected.slice(),
        name: formData.name,
        email: formData.email,
        phone: formData.phone
      })
    }).then(function (r) { return r.json(); }).then(function (data) {
      if (data.error) throw data;
      return data; // { orderId, paymentLink, reservedUntil, total }
    });
  };

  // ===== Demo-mode на localStorage =========================================
  TicketWidget.prototype.demoKey = function () {
    return 'tw-demo-seats-' + this.cfg.eventId;
  };

  TicketWidget.prototype.demoLoad = function () {
    try {
      var raw = localStorage.getItem(this.demoKey());
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return null;
  };

  TicketWidget.prototype.demoSave = function (seats) {
    try {
      localStorage.setItem(this.demoKey(), JSON.stringify(seats));
    } catch (e) {}
  };

  TicketWidget.prototype.demoInitialSeats = function () {
    var allIds = [];
    for (var i = 0; i < HALL_ROWS.length; i++) {
      var r = HALL_ROWS[i];
      for (var s = 0; s < r.sections.length; s++) {
        var sec = r.sections[s];
        for (var k = 0; k < sec.length; k++) {
          allIds.push(seatId(r.zone, r.row, sec[k]));
        }
      }
    }
    var map = {};
    // Помечаем фиксированный набор как 'paid' (для разнообразия в демо)
    // Используем псевдослучайность с фиксированным сидом, чтобы между запусками было стабильно.
    var seed = 42;
    function nextRand() { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; }
    for (var n = 0; n < allIds.length; n++) {
      if (nextRand() < CONFIG.DEMO_PAID_FRACTION) {
        map[allIds[n]] = { status: 'paid' };
      } else {
        map[allIds[n]] = { status: 'free' };
      }
    }
    return map;
  };

  TicketWidget.prototype.demoFetchSeats = function () {
    var stored = this.demoLoad();
    if (!stored) {
      stored = this.demoInitialSeats();
      this.demoSave(stored);
    }
    // освобождаем истёкшие резервы
    var now = new Date().toISOString();
    var changed = false;
    for (var id in stored) {
      if (stored[id].status === 'reserved' && stored[id].reservedUntil && stored[id].reservedUntil < now) {
        stored[id] = { status: 'free' };
        changed = true;
      }
    }
    if (changed) this.demoSave(stored);
    this.state.seats = stored;
    return Promise.resolve();
  };

  TicketWidget.prototype.demoReserve = function (formData) {
    var stored = this.demoLoad() || this.demoInitialSeats();
    var conflicts = [];
    for (var i = 0; i < this.state.selected.length; i++) {
      var id = this.state.selected[i];
      if (stored[id] && (stored[id].status === 'paid' || stored[id].status === 'reserved')) {
        conflicts.push(id);
      }
    }
    if (conflicts.length) {
      return Promise.reject({ error: 'seats_unavailable', conflictSeats: conflicts });
    }
    var orderId = 'demo_' + Math.random().toString(36).slice(2, 10);
    var reservedUntil = new Date(Date.now() + CONFIG.RESERVE_MINUTES * 60 * 1000).toISOString();
    var total = 0;
    for (var j = 0; j < this.state.selected.length; j++) {
      var sid = this.state.selected[j];
      total += this.seatInfo(sid).price;
      stored[sid] = { status: 'reserved', orderId: orderId, reservedUntil: reservedUntil };
    }
    this.demoSave(stored);
    this.state.seats = stored;
    console.log('[TicketWidget DEMO] резерв создан', { orderId: orderId, formData: formData, seats: this.state.selected.slice(), total: total });
    return Promise.resolve({
      orderId: orderId,
      paymentLink: 'https://teatr-ulger.example/pay?order=' + orderId + '&amount=' + total,
      reservedUntil: reservedUntil,
      total: total
    });
  };

  // ===== Модалка регистрации ==============================================
  TicketWidget.prototype.openModal = function () {
    if (!this.state.selected.length) return;
    var self = this;
    var backdrop = document.createElement('div');
    backdrop.className = 'tw-modal-backdrop tw-root';
    backdrop.innerHTML =
      '<div class="tw-modal">' +
        '<h2>Регистрация</h2>' +
        '<div class="tw-modal-subtitle">' + self.state.selected.length + ' ' + pluralSeats(self.state.selected.length) + ' · ' + self.calcTotal() + ' ₽</div>' +
        '<form data-role="form" novalidate>' +
          '<div class="tw-field" data-field="name"><label>Имя</label><input type="text" name="name" autocomplete="name"><div class="tw-field-error">Минимум 2 символа</div></div>' +
          '<div class="tw-field" data-field="email"><label>Email</label><input type="email" name="email" autocomplete="email"><div class="tw-field-error">Введите корректный email</div></div>' +
          '<div class="tw-field" data-field="phone"><label>Телефон</label><input type="tel" name="phone" autocomplete="tel" placeholder="+7 (___) ___-__-__"><div class="tw-field-error">Введите телефон полностью</div></div>' +
          '<div class="tw-modal-disclaimer">Нажимая «Подтвердить», вы соглашаетесь с обработкой персональных данных.</div>' +
          '<div class="tw-modal-actions">' +
            '<button type="submit" class="tw-btn-primary" data-role="submit">Подтвердить</button>' +
            '<button type="button" class="tw-btn-secondary" data-role="cancel">Отмена</button>' +
          '</div>' +
        '</form>' +
      '</div>';
    document.body.appendChild(backdrop);
    document.body.classList.add('tw-no-scroll');

    var form = backdrop.querySelector('[data-role="form"]');
    var phoneInput = form.querySelector('input[name="phone"]');
    attachPhoneMask(phoneInput);

    backdrop.querySelector('[data-role="cancel"]').addEventListener('click', function () {
      closeModal(backdrop);
    });
    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) closeModal(backdrop);
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      self.submitForm(form, backdrop);
    });
  };

  TicketWidget.prototype.calcTotal = function () {
    var t = 0;
    for (var i = 0; i < this.state.selected.length; i++) t += this.seatInfo(this.state.selected[i]).price;
    return t;
  };

  TicketWidget.prototype.submitForm = function (form, backdrop) {
    var self = this;
    var fields = ['name', 'email', 'phone'];
    var values = {};
    var valid = true;

    for (var i = 0; i < fields.length; i++) {
      var field = form.querySelector('[data-field="' + fields[i] + '"]');
      var input = field.querySelector('input');
      var val = (input.value || '').trim();
      values[fields[i]] = val;
      field.classList.remove('tw-field--error');

      if (fields[i] === 'name' && val.length < 2) { field.classList.add('tw-field--error'); valid = false; }
      if (fields[i] === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) { field.classList.add('tw-field--error'); valid = false; }
      if (fields[i] === 'phone' && val.replace(/\D/g, '').length < 11) { field.classList.add('tw-field--error'); valid = false; }
    }
    if (!valid) return;

    var submitBtn = form.querySelector('[data-role="submit"]');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Отправляем…';

    self.reserveSeats(values).then(function (data) {
      // Письмо через EmailJS (если настроен) — иначе просто пишем в консоль
      return self.sendEmail(values, data).then(function () { return data; }, function (err) {
        console.warn('[TicketWidget] EmailJS не отправил письмо', err);
        return data; // продолжаем — заявка всё равно создана
      });
    }).then(function (data) {
      self.showSuccess(backdrop, values, data);
      self.state.selected = [];
      self.refreshSeatVisuals();
      self.refreshSummary();
    }).catch(function (err) {
      console.error('[TicketWidget] reserve error', err);
      submitBtn.disabled = false;
      submitBtn.textContent = 'Подтвердить';
      if (err && err.error === 'seats_unavailable') {
        closeModal(backdrop);
        self.fetchSeats().then(function () {
          self.dropConflicts();
          self.refreshSeatVisuals();
          self.refreshSummary();
        });
        self.showToast('Часть мест заняли другие. Выберите заново.');
      } else {
        self.showToast('Не удалось забронировать. Попробуйте ещё раз.');
      }
    });
  };

  TicketWidget.prototype.sendEmail = function (formData, reserveData) {
    if (!this.cfg.emailjsPublic || !this.cfg.emailjsService || !this.cfg.emailjsTemplate) {
      console.log('[TicketWidget DEMO] письмо (EmailJS не настроен)', {
        to: formData.email,
        name: formData.name,
        seats: this.state.selected.slice(),
        total: reserveData.total,
        paymentLink: reserveData.paymentLink
      });
      return Promise.resolve();
    }
    if (typeof emailjs === 'undefined') {
      return Promise.reject(new Error('EmailJS SDK не загружен'));
    }

    var seatsText = '';
    for (var i = 0; i < this.state.selected.length; i++) {
      var info = this.seatInfo(this.state.selected[i]);
      seatsText += '  • ' + info.label + ' — ' + info.price + ' ₽\n';
    }

    var params = {
      name: formData.name,
      email: formData.email,
      phone: formData.phone,
      event_title: this.cfg.eventTitle,
      event_datetime: formatRussianDateTime(this.cfg.eventDatetime),
      seats_text: seatsText,
      total: reserveData.total,
      payment_link: reserveData.paymentLink,
      reserve_minutes: CONFIG.RESERVE_MINUTES,
      organizer: this.cfg.organizer,
      organizer_email: this.cfg.organizerEmail
    };

    return emailjs.send(this.cfg.emailjsService, this.cfg.emailjsTemplate, params, this.cfg.emailjsPublic);
  };

  TicketWidget.prototype.showSuccess = function (backdrop, formData, reserveData) {
    var seatsHtml = '';
    for (var i = 0; i < this.state.selected.length; i++) {
      var info = this.seatInfo(this.state.selected[i]);
      seatsHtml += '<div class="tw-seat-list-item">• ' + escapeHtml(info.label) + ' — ' + info.price + ' ₽</div>';
    }
    var reservedUntilLocal = new Date(reserveData.reservedUntil);
    var timeStr = ('0' + reservedUntilLocal.getHours()).slice(-2) + ':' + ('0' + reservedUntilLocal.getMinutes()).slice(-2);

    var modal = backdrop.querySelector('.tw-modal');
    modal.innerHTML =
      '<div class="tw-success">' +
        '<div class="tw-success-icon">✓</div>' +
        '<h2>Заявка принята</h2>' +
        '<p>Спасибо, ' + escapeHtml(formData.name) + '! Мы продублировали детали на <strong>' + escapeHtml(formData.email) + '</strong>.</p>' +
        '<div class="tw-seat-list">' + seatsHtml +
          '<div style="margin-top:8px; font-weight:500;">Итого: ' + reserveData.total + ' ₽</div>' +
        '</div>' +
        '<div class="tw-success-timer">⚠ Места забронированы до <strong>' + timeStr + '</strong>. Если оплата не поступит — бронь снимется.</div>' +
        '<a class="tw-pay-link" href="' + reserveData.paymentLink + '" target="_blank" rel="noopener">Оплатить ' + reserveData.total + ' ₽</a>' +
        '<div class="tw-modal-actions" style="margin-top:14px;">' +
          '<button type="button" class="tw-btn-secondary" data-role="close">Закрыть</button>' +
        '</div>' +
      '</div>';

    modal.querySelector('[data-role="close"]').addEventListener('click', function () {
      closeModal(backdrop);
    });
  };

  // ===== Утилиты ===========================================================
  TicketWidget.prototype.showError = function (msg) {
    this.elements.errorBanner.textContent = msg;
    this.elements.errorBanner.classList.remove('tw-hidden');
  };

  TicketWidget.prototype.showToast = function (msg) {
    var wrap = document.querySelector('.tw-toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'tw-toast-wrap';
      document.body.appendChild(wrap);
    }
    var toast = document.createElement('div');
    toast.className = 'tw-toast';
    toast.textContent = msg;
    wrap.appendChild(toast);
    requestAnimationFrame(function () { toast.classList.add('tw-toast--show'); });
    setTimeout(function () {
      toast.classList.remove('tw-toast--show');
      setTimeout(function () { toast.remove(); }, 250);
    }, 2600);
  };

  function closeModal(backdrop) {
    backdrop.remove();
    document.body.classList.remove('tw-no-scroll');
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function escapeAttr(s) { return escapeHtml(s); }

  function parseSeatNumber(id) {
    var p = id.split('-');
    return p[p.length - 1];
  }

  function pluralSeats(n) {
    var mod10 = n % 10, mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return 'место';
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'места';
    return 'мест';
  }

  function formatRussianDateTime(iso) {
    // iso = "2026-05-20T20:00"
    var months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
                  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
    try {
      var parts = iso.split('T');
      var d = parts[0].split('-');
      var t = (parts[1] || '20:00').split(':');
      var day = parseInt(d[2], 10);
      var month = months[parseInt(d[1], 10) - 1];
      var hh = ('0' + t[0]).slice(-2);
      var mm = ('0' + t[1]).slice(-2);
      return day + ' ' + month + ' ' + d[0] + ' · ' + hh + ':' + mm;
    } catch (e) {
      return iso;
    }
  }

  function attachPhoneMask(input) {
    // Простая маска +7 (XXX) XXX-XX-XX
    function format(value) {
      var digits = value.replace(/\D/g, '');
      if (digits[0] === '8') digits = '7' + digits.slice(1);
      if (digits[0] !== '7') digits = '7' + digits;
      digits = digits.slice(0, 11);
      var d = digits.split('');
      var out = '+7';
      if (d.length > 1) out += ' (' + d.slice(1, 4).join('');
      if (d.length >= 4) out += ')';
      if (d.length > 4) out += ' ' + d.slice(4, 7).join('');
      if (d.length > 7) out += '-' + d.slice(7, 9).join('');
      if (d.length > 9) out += '-' + d.slice(9, 11).join('');
      return out;
    }
    input.addEventListener('input', function () {
      input.value = format(input.value);
    });
    input.addEventListener('focus', function () {
      if (!input.value) input.value = '+7 (';
    });
  }

  // ===== Автомонтирование ==================================================
  function mountAll() {
    var roots = document.querySelectorAll('#ticket-widget, [data-ticket-widget]');
    for (var i = 0; i < roots.length; i++) {
      if (roots[i].__twMounted) continue;
      roots[i].__twMounted = true;
      new TicketWidget(roots[i]);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountAll);
  } else {
    mountAll();
  }

  // Экспорт для отладки
  window.TicketWidget = TicketWidget;
})();
