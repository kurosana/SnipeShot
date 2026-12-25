/**
 * ねらいうちゲーム - メインアプリ
 */
(function () {
  const $ = (sel) => document.querySelector(sel);

  const screens = {
    start: $("#screen-start"),
    setup: $("#screen-setup"),
    game: $("#screen-game"),
    loading: $("#screen-loading"),
  };

  const state = {
    modeKey: "standard",
    modeLabel: "",
    timeSec: 120,
    conditions: [],
    hits: [],
    duelActive: false,
    duelRevealed: false,
    timerInterval: null,
    remainingSec: 0,
    duelPopupShown: false,
    duelCancelled: false,
    answerPreview: false,
    cheatEverUsed: false,
    prevResultStats: null,
    prevConditionSignature: null,
    aiMode: false,
    aiToken: 0,
    aiLocked: true,
    playerCanAct: false,
  };

  const setupState = {
    selectedMode: null,
    randomFirst: true,
  };

  const TWEET_LIMIT = 280;
  const URL_TWEET_LEN = 23;

  function resetSetupSelection() {
    setupState.selectedMode = null;
    $("#btn-mode-standard").classList.remove("pressed");
    $("#btn-mode-gen").classList.remove("pressed");
    $("#btn-start-setup").hidden = true;
    $("#setup-ai").hidden = true;
    updateGenerationSelectState();
  }

  function selectSetupMode(mode) {
    setupState.selectedMode = mode;
    $("#btn-mode-standard").classList.toggle("pressed", mode === "standard");
    $("#btn-mode-gen").classList.toggle("pressed", mode === "gen");
    $("#btn-start-setup").hidden = false;
    $("#setup-ai").hidden = false;
    updateGenerationSelectState();
  }

  function updateGenerationSelectState() {
    const sel = $("#select-generation");
    if (!sel) return;
    sel.disabled = setupState.selectedMode !== "gen";
  }

  function updateRandomFirstUI() {
    $("#btn-random-on").classList.toggle("pressed", setupState.randomFirst);
    $("#btn-random-off").classList.toggle("pressed", !setupState.randomFirst);
  }

  function getSelectedGameMode() {
    if (setupState.selectedMode === "standard") {
      const mode = DataStore.index.modes.find((m) => m.key === "standard");
      return { key: "standard", label: mode?.label || "スタンダード" };
    }
    if (setupState.selectedMode === "gen") {
      const key = $("#select-generation").value;
      const mode = DataStore.index.modes.find((m) => m.key === key);
      if (mode) return { key: mode.key, label: mode.label };
    }
    return null;
  }

  function isFullPokedexMode(modeKey = state.modeKey) {
    return modeKey === "standard" || modeKey === "all";
  }

  let editingRowId = null;
  let searchKind = null;
  let conditionCounter = 0;

  function showScreen(name) {
    Object.values(screens).forEach((el) => el.classList.remove("active"));
    screens[name].classList.add("active");
  }

  function confirmDialog(message) {
    return new Promise((resolve) => {
      const dlg = $("#dialog-confirm");
      $("#dialog-message").textContent = message;
      dlg.classList.add("active");
      dlg.setAttribute("aria-hidden", "false");

      const yes = () => cleanup(true);
      const no = () => cleanup(false);

      function cleanup(result) {
        dlg.classList.remove("active");
        dlg.setAttribute("aria-hidden", "true");
        $("#dialog-yes").removeEventListener("click", yes);
        $("#dialog-no").removeEventListener("click", no);
        resolve(result);
      }

      $("#dialog-yes").addEventListener("click", yes);
      $("#dialog-no").addEventListener("click", no);
    });
  }

  function newCondition() {
    conditionCounter += 1;
    return {
      id: `cond-${conditionCounter}`,
      kind: "",
      typeId: null,
      typeName: "",
      abilityId: null,
      abilityName: "",
      moveId: null,
      moveName: "",
      eggId: null,
      eggName: "",
      statKey: "",
      statValue: "",
      effKey: "",
      op: "",
      excluded: false,
    };
  }

  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function updateTimerDisplay() {
    const text = formatTime(state.remainingSec);
    const duelEl = $("#duel-timer");
    const bannerEl = $("#banner-timer");
    if (duelEl) duelEl.textContent = text;
    if (bannerEl) {
      bannerEl.textContent = text;
      bannerEl.classList.toggle("timer-urgent", state.remainingSec <= 10 && state.remainingSec > 0);
    }
  }

  function stopTimer() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
  }

  function clearTimerDisplay() {
    const duelEl = $("#duel-timer");
    const bannerEl = $("#banner-timer");
    const text = formatTime(state.timeSec);
    if (duelEl) duelEl.textContent = text;
    if (bannerEl) {
      bannerEl.textContent = "";
      bannerEl.classList.remove("timer-urgent");
    }
  }

  function triggerScreenShake() {
    const screen = $("#screen-game");
    if (!screen) return;
    screen.classList.remove("screen-shake");
    void screen.offsetWidth;
    screen.classList.add("screen-shake");
    setTimeout(() => screen.classList.remove("screen-shake"), 360);
  }

  function triggerDuelPopupShake() {
    const popup = document.querySelector("#overlay-duel .duel-popup");
    if (!popup) return;
    popup.classList.remove("screen-shake");
    void popup.offsetWidth;
    popup.classList.add("screen-shake");
    setTimeout(() => popup.classList.remove("screen-shake"), 360);
  }

  function getConditionKindsForMode() {
    if (isFullPokedexMode()) return CONFIG.conditionKinds;
    return CONFIG.conditionKinds.filter((k) => k.value !== "egg");
  }

  function hasActiveConditions() {
    return state.conditions.some((c) => !c.excluded && FilterEngine.isComplete(c));
  }

  function clearDobonStack() {
    const stack = $("#dobon-stack");
    if (!stack) return;
    stack.innerHTML = "";
    stack.hidden = true;
  }

  function appendDobon() {
    const stack = $("#dobon-stack");
    if (!stack) return;
    let item = stack.querySelector(".dobon-item");
    if (!item) {
      item = document.createElement("div");
      item.className = "dobon-item";
      item.innerHTML = `<img src="${CONFIG.imgFolder}/dobon.png" alt="ドボン" class="dobon-image"><p class="dobon-note">※除外ボタンを押して継続してください</p>`;
      stack.appendChild(item);
    }
    stack.hidden = false;
    const img = item.querySelector(".dobon-image");
    if (img) {
      const onSlamEnd = (e) => {
        if (e.animationName !== "dobon-slam") return;
        img.removeEventListener("animationend", onSlamEnd);
        triggerScreenShake();
      };
      img.removeEventListener("animationend", onSlamEnd);
      img.classList.remove("dobon-slam");
      void img.offsetWidth;
      img.classList.add("dobon-slam");
      img.addEventListener("animationend", onSlamEnd);
    }
  }

  function showResultStats() {
    const statsBlock = $("#result-stats-block");
    if (statsBlock) statsBlock.hidden = false;
    const wrap = $("#result-answer-wrap");
    if (wrap) wrap.hidden = true;
  }

  function hideResultStats() {
    const statsBlock = $("#result-stats-block");
    if (statsBlock) statsBlock.hidden = true;
  }

  function conditionSignature() {
    return JSON.stringify(
      state.conditions.map((c) => ({
        id: c.id,
        excluded: c.excluded,
        kind: c.kind,
        op: c.op,
        typeId: c.typeId,
        abilityId: c.abilityId,
        moveId: c.moveId,
        eggId: c.eggId,
        statKey: c.statKey,
        statValue: c.statValue,
        effKey: c.effKey,
      }))
    );
  }

  function checkDobon(prevCount, prevLines, count, lines, conditionsChanged) {
    if (prevCount == null || prevLines == null) return;
    if (!hasActiveConditions()) return;
    if (!conditionsChanged) return;
    const linesStuck = lines === 0 || lines === 1;
    if (!linesStuck) return;
    const statsChanged = prevCount !== count || prevLines !== lines;
    const countUnchanged = count >= prevCount;
    if (countUnchanged || statsChanged) {
      appendDobon();
    }
  }

  function resetDuelState() {
    stopTimer();
    state.duelActive = false;
    state.duelRevealed = false;
    state.duelPopupShown = false;
    state.duelCancelled = false;
    hideDuelUI();
    clearTimerDisplay();
    $("#btn-reveal").hidden = true;
    const shareBtn = $("#btn-share-x");
    if (shareBtn) shareBtn.hidden = true;
    const bannerZone = $("#banner-zone");
    if (bannerZone) bannerZone.classList.remove("banner-zone--duel");
  }

  function startTimer() {
    stopTimer();
    state.remainingSec = state.timeSec;
    updateTimerDisplay();
    state.timerInterval = setInterval(() => {
      if (state.remainingSec > 0) {
        state.remainingSec -= 1;
        updateTimerDisplay();
      }
      if (state.remainingSec <= 0) {
        stopTimer();
      }
    }, 1000);
  }

  function showDuelUI() {
    $("#banner-duel-row").hidden = false;
    $("#btn-cancel-duel").hidden = false;
    const bannerZone = $("#banner-zone");
    if (bannerZone) bannerZone.classList.add("banner-zone--duel");
    if (!state.duelRevealed) $("#btn-reveal").hidden = false;
  }

  function hideDuelUI() {
    $("#banner-duel-row").hidden = true;
    $("#btn-cancel-duel").hidden = true;
    $("#btn-reveal").hidden = true;
    const bannerZone = $("#banner-zone");
    if (bannerZone) bannerZone.classList.remove("banner-zone--duel");
  }

  function showDuelPopup() {
    if (state.duelPopupShown || state.duelCancelled) return;
    state.duelPopupShown = true;
    state.duelActive = true;
    const overlay = $("#overlay-duel");
    overlay.classList.add("active");
    overlay.setAttribute("aria-hidden", "false");
    showDuelUI();
    startTimer();
    triggerDuelPopupShake();
    setTimeout(() => {
      overlay.classList.remove("active");
      overlay.setAttribute("aria-hidden", "true");
    }, 3000);
  }

  function cancelDuelMode() {
    resetDuelState();
    state.duelCancelled = true;
    if (!state.duelRevealed) {
      showResultStats();
    }
    if (state.aiMode && currentLines() > 2) {
      const token = state.aiToken;
      beginPlayerTurn(token);
    }
  }

  function refreshResults({ skipDobon = false } = {}) {
    const prevCount = state.prevResultStats?.count ?? null;
    const prevLines = state.prevResultStats?.lines ?? null;

    state.hits = FilterEngine.applyAll(DataStore.pokemon, state.conditions);
    const { count, lines } = FilterEngine.countResults(state.hits);

    if (!skipDobon) {
      const sig = conditionSignature();
      const conditionsChanged = sig !== state.prevConditionSignature;
      state.prevConditionSignature = sig;
      checkDobon(prevCount, prevLines, count, lines, conditionsChanged);
      state.prevResultStats = { count, lines };
    }

    $("#result-count").textContent = String(count);
    $("#result-lines").textContent = String(lines);

    if (state.answerPreview) {
      renderAnswerList();
    }

    updateAiOkButton();

    if (!state.duelRevealed && !state.duelCancelled && FilterEngine.shouldDuel(lines)) {
      showDuelPopup();
    }
    if (!FilterEngine.shouldDuel(lines)) {
      state.duelCancelled = false;
      state.duelPopupShown = false;
      state.duelActive = false;
      if (!state.duelRevealed) hideDuelUI();
    }
  }

  function renderValueCell(cond) {
    if (!cond.kind) {
      return '<span class="cell-placeholder">—</span>';
    }
    if (cond.kind === "type") {
      if (cond.typeId == null) {
        return '<button type="button" class="btn-pick btn-pick-type">タイプを選ぶ</button>';
      }
      if (cond.typeId === "single") {
        return `<button type="button" class="btn-pick btn-pick-type picked">
          <img src="${CONFIG.imgFolder}/only.png" alt="" class="type-icon-sm">
          <span>単タイプ</span>
        </button>`;
      }
      const t = DataStore.typeById.get(cond.typeId);
      const icon = t ? `${CONFIG.imgFolder}/${t.icon}.png` : "";
      return `<button type="button" class="btn-pick btn-pick-type picked">
        ${icon ? `<img src="${icon}" alt="" class="type-icon-sm">` : ""}
        <span>${escapeHtml(cond.typeName)}</span>
      </button>`;
    }
    if (cond.kind === "ability") {
      if (cond.abilityId == null) {
        return '<button type="button" class="btn-pick btn-pick-ability">とくせいを選ぶ</button>';
      }
      return `<button type="button" class="btn-pick btn-pick-ability picked">${escapeHtml(cond.abilityName)}</button>`;
    }
    if (cond.kind === "move") {
      if (cond.moveId == null) {
        return '<button type="button" class="btn-pick btn-pick-move">わざを選ぶ</button>';
      }
      return `<button type="button" class="btn-pick btn-pick-move picked">${escapeHtml(cond.moveName)}</button>`;
    }
    if (cond.kind === "egg") {
      if (cond.eggId == null) {
        return '<button type="button" class="btn-pick btn-pick-egg">タマゴグループを選ぶ</button>';
      }
      return `<button type="button" class="btn-pick btn-pick-egg picked">${escapeHtml(cond.eggName)}</button>`;
    }
    if (cond.kind === "stat") {
      const opts =
        `<option value="">選択</option>` +
        Object.entries(CONFIG.statLabels)
          .map(([k, label]) => `<option value="${k}"${cond.statKey === k ? " selected" : ""}>${label}</option>`)
          .join("");
      return `<div class="stat-inputs">
        <select class="select-stat">${opts}</select>
        <input type="number" class="input-stat" min="0" max="999" inputmode="numeric" placeholder="数値" value="${escapeHtml(cond.statValue)}">
      </div>`;
    }
    if (cond.kind === "efficacy") {
      let typeBtn;
      if (cond.typeId == null || cond.typeId === "single") {
        typeBtn = '<button type="button" class="btn-pick btn-pick-type">タイプを選ぶ</button>';
      } else {
        const t = DataStore.typeById.get(cond.typeId);
        const icon = t ? `${CONFIG.imgFolder}/${t.icon}.png` : "";
        typeBtn = `<button type="button" class="btn-pick btn-pick-type picked">
          ${icon ? `<img src="${icon}" alt="" class="type-icon-sm">` : ""}
          <span>${escapeHtml(cond.typeName)}</span>
        </button>`;
      }
      const opts =
        `<option value="">選択</option>` +
        Object.entries(CONFIG.efficacyLabels || {})
          .map(([k, label]) => `<option value="${k}"${cond.effKey === k ? " selected" : ""}>${label}</option>`)
          .join("");
      return `<div class="stat-inputs">
        ${typeBtn}
        <select class="select-efficacy">${opts}</select>
      </div>`;
    }
    return "";
  }

  function renderOpCell(cond) {
    if (!cond.kind) return '<span class="cell-placeholder">—</span>';

    if (cond.kind === "type" && cond.typeId === "single") {
      return `<div class="op-toggle">
        <button type="button" class="btn-op${cond.op === "is_single" ? " active" : ""}" data-op="is_single">である</button>
        <button type="button" class="btn-op${cond.op === "not_single" ? " active" : ""}" data-op="not_single">でない</button>
      </div>`;
    }
    if (cond.kind === "type" || cond.kind === "ability") {
      return `<div class="op-toggle">
        <button type="button" class="btn-op${cond.op === "has" ? " active" : ""}" data-op="has">持つ</button>
        <button type="button" class="btn-op${cond.op === "not" ? " active" : ""}" data-op="not">持たない</button>
      </div>`;
    }
    if (cond.kind === "move") {
      return `<div class="op-toggle">
        <button type="button" class="btn-op${cond.op === "learn" ? " active" : ""}" data-op="learn">覚える</button>
        <button type="button" class="btn-op${cond.op === "notlearn" ? " active" : ""}" data-op="notlearn">覚えない</button>
      </div>`;
    }
    if (cond.kind === "egg") {
      return `<div class="op-toggle">
        <button type="button" class="btn-op${cond.op === "is" ? " active" : ""}" data-op="is">である</button>
        <button type="button" class="btn-op${cond.op === "not" ? " active" : ""}" data-op="not">でない</button>
      </div>`;
    }
    if (cond.kind === "stat") {
      return `<div class="op-toggle">
        <button type="button" class="btn-op${cond.op === "gte" ? " active" : ""}" data-op="gte">以上</button>
        <button type="button" class="btn-op${cond.op === "lte" ? " active" : ""}" data-op="lte">以下</button>
      </div>`;
    }
    if (cond.kind === "efficacy") {
      return `<div class="op-toggle">
        <button type="button" class="btn-op${cond.op === "is" ? " active" : ""}" data-op="is">である</button>
        <button type="button" class="btn-op${cond.op === "not" ? " active" : ""}" data-op="not">でない</button>
      </div>`;
    }
    return "";
  }

  function renderConditions() {
    const tbody = $("#conditions-body");
    tbody.innerHTML = state.conditions
      .map((cond, idx) => {
        const kindOpts = getConditionKindsForMode()
          .map(
            (k) => `<option value="${k.value}"${cond.kind === k.value ? " selected" : ""}>${k.label}</option>`
          )
          .join("");
        return `<tr data-id="${cond.id}"${cond.excluded ? ' class="condition-excluded"' : ""}>
          <td class="col-no">${idx + 1}</td>
          <td class="col-kind">
            <select class="select-kind">
              <option value="">選択</option>
              ${kindOpts}
            </select>
          </td>
          <td class="col-value">${renderValueCell(cond)}</td>
          <td class="col-op">${renderOpCell(cond)}</td>
          <td class="col-actions">
            <div class="cell-actions">
              <button type="button" class="btn-del" aria-label="削除">×</button>
              <button type="button" class="btn-exclude${cond.excluded ? " active" : ""}" aria-label="${cond.excluded ? "除外を解除" : "検索から除外"}">${cond.excluded ? "戻す" : "除外"}</button>
            </div>
          </td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("tr").forEach((tr) => {
      const id = tr.dataset.id;
      const cond = state.conditions.find((c) => c.id === id);
      if (!cond) return;

      tr.querySelector(".select-kind")?.addEventListener("change", (e) => {
        cond.kind = e.target.value;
        cond.typeId = null;
        cond.typeName = "";
        cond.abilityId = null;
        cond.abilityName = "";
        cond.moveId = null;
        cond.moveName = "";
        cond.eggId = null;
        cond.eggName = "";
        cond.statKey = "";
        cond.statValue = "";
        cond.effKey = "";
        cond.op = "";
        renderConditions();
        refreshResults();
      });

      tr.querySelector(".btn-pick-type")?.addEventListener("click", () => {
        editingRowId = cond.id;
        openTypePicker({ forEfficacy: cond.kind === "efficacy" });
      });
      tr.querySelector(".btn-pick-ability")?.addEventListener("click", () => {
        editingRowId = cond.id;
        openSearch("ability");
      });
      tr.querySelector(".btn-pick-move")?.addEventListener("click", () => {
        editingRowId = cond.id;
        openSearch("move");
      });
      tr.querySelector(".btn-pick-egg")?.addEventListener("click", () => {
        editingRowId = cond.id;
        openEggPicker();
      });

      tr.querySelector(".select-stat")?.addEventListener("change", (e) => {
        cond.statKey = e.target.value;
        refreshResults();
      });
      tr.querySelector(".input-stat")?.addEventListener("input", (e) => {
        cond.statValue = e.target.value;
        refreshResults();
      });
      tr.querySelector(".select-efficacy")?.addEventListener("change", (e) => {
        cond.effKey = e.target.value;
        refreshResults();
      });

      tr.querySelectorAll(".btn-op").forEach((btn) => {
        btn.addEventListener("click", () => {
          cond.op = btn.dataset.op;
          renderConditions();
          refreshResults();
        });
      });

      tr.querySelector(".btn-exclude")?.addEventListener("click", () => {
        cond.excluded = !cond.excluded;
        clearDobonStack();
        renderConditions();
        refreshResults();
      });

      tr.querySelector(".btn-del")?.addEventListener("click", async () => {
        const ok = await confirmDialog("この条件を削除しますか？");
        if (!ok) return;
        state.conditions = state.conditions.filter((c) => c.id !== cond.id);
        if (state.conditions.length === 0) state.conditions.push(newCondition());
        clearDobonStack();
        renderConditions();
        refreshResults();
      });
    });
  }

  function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatPokemonName(name) {
    const s = String(name ?? "");
    const m = s.match(/^(.+?)（(.+)）$/);
    if (!m) return escapeHtml(s);
    return `${escapeHtml(m[1])}<span class="form-suffix">（${escapeHtml(m[2])}）</span>`;
  }

  function openTypePicker(opts = {}) {
    const forEfficacy = !!opts.forEfficacy;
    const list = $("#type-list");
    const typeButtons = DataStore.types
      .map(
        (t) => `<button type="button" class="type-btn" data-id="${t.id}">
          <img src="${CONFIG.imgFolder}/${t.icon}.png" alt="">
          <span>${escapeHtml(t.name)}</span>
        </button>`
      )
      .join("");
    list.innerHTML =
      typeButtons +
      (forEfficacy
        ? ""
        : `<button type="button" class="type-btn" data-id="single">
        <img src="${CONFIG.imgFolder}/only.png" alt="">
        <span>単タイプ</span>
      </button>`);
    list.querySelectorAll(".type-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cond = state.conditions.find((c) => c.id === editingRowId);
        if (!cond) return;
        if (btn.dataset.id === "single") {
          cond.typeId = "single";
          cond.typeName = "単タイプ";
          cond.op = "";
        } else {
          const tid = Number(btn.dataset.id);
          const t = DataStore.typeById.get(tid);
          cond.typeId = tid;
          cond.typeName = t?.name ?? "";
          if (cond.kind !== "efficacy") cond.op = "";
        }
        closeTypePicker();
        renderConditions();
        refreshResults();
      });
    });
    const ov = $("#overlay-type");
    ov.classList.add("active");
    ov.setAttribute("aria-hidden", "false");
  }

  function closeTypePicker() {
    const ov = $("#overlay-type");
    ov.classList.remove("active");
    ov.setAttribute("aria-hidden", "true");
    editingRowId = null;
  }

  function openEggPicker() {
    const list = $("#egg-list");
    list.innerHTML = DataStore.eggGroups
      .map(
        (g) => `<button type="button" class="type-btn" data-id="${g.id}">
          <span>${escapeHtml(g.name)}</span>
        </button>`
      )
      .join("");
    list.querySelectorAll(".type-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cond = state.conditions.find((c) => c.id === editingRowId);
        if (!cond) return;
        const eid = Number(btn.dataset.id);
        const g = DataStore.eggById.get(eid);
        cond.eggId = eid;
        cond.eggName = g?.name ?? "";
        closeEggPicker();
        renderConditions();
        refreshResults();
      });
    });
    const ov = $("#overlay-egg");
    ov.classList.add("active");
    ov.setAttribute("aria-hidden", "false");
  }

  function closeEggPicker() {
    const ov = $("#overlay-egg");
    ov.classList.remove("active");
    ov.setAttribute("aria-hidden", "true");
    editingRowId = null;
  }

  function openSearch(kind) {
    searchKind = kind;
    const input = $("#search-input");
    input.placeholder = kind === "ability" ? "とくせい名で検索" : "わざ名で検索";
    input.value = "";
    renderSearchResults("");
    const ov = $("#overlay-search");
    ov.classList.add("active");
    ov.setAttribute("aria-hidden", "false");
    syncSearchOverlayViewport();
    bindSearchViewportFix(true);
    input.focus({ preventScroll: true });
  }

  function closeSearch() {
    const ov = $("#overlay-search");
    ov.classList.remove("active");
    ov.setAttribute("aria-hidden", "true");
    bindSearchViewportFix(false);
    clearSearchOverlayViewport();
    searchKind = null;
    editingRowId = null;
  }

  /** X アプリ内ブラウザ等でキーボード表示時に fixed オーバーレイの当たり判定がずれる対策 */
  function syncSearchOverlayViewport() {
    const ov = $("#overlay-search");
    if (!ov || !ov.classList.contains("active")) return;
    const vv = window.visualViewport;
    if (!vv) {
      clearSearchOverlayViewport();
      return;
    }
    ov.style.left = "0";
    ov.style.right = "0";
    ov.style.bottom = "auto";
    ov.style.top = `${vv.offsetTop}px`;
    ov.style.height = `${vv.height}px`;
    ov.style.transform = "";
  }

  function clearSearchOverlayViewport() {
    const ov = $("#overlay-search");
    if (!ov) return;
    ov.style.top = "";
    ov.style.left = "";
    ov.style.right = "";
    ov.style.bottom = "";
    ov.style.height = "";
    ov.style.transform = "";
  }

  let searchViewportBound = false;
  function onSearchViewportChange() {
    syncSearchOverlayViewport();
  }

  function bindSearchViewportFix(on) {
    const vv = window.visualViewport;
    if (on && !searchViewportBound) {
      window.addEventListener("resize", onSearchViewportChange);
      if (vv) {
        vv.addEventListener("resize", onSearchViewportChange);
        vv.addEventListener("scroll", onSearchViewportChange);
      }
      searchViewportBound = true;
    } else if (!on && searchViewportBound) {
      window.removeEventListener("resize", onSearchViewportChange);
      if (vv) {
        vv.removeEventListener("resize", onSearchViewportChange);
        vv.removeEventListener("scroll", onSearchViewportChange);
      }
      searchViewportBound = false;
    }
  }

  function normalizeJaSearch(text) {
    return String(text ?? "")
      .toLowerCase()
      .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/\u3000/g, " ")
      .replace(/[\u3041-\u3096]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
  }

  function renderSearchResults(query) {
    const q = normalizeJaSearch(query.trim());
    const list = searchKind === "ability" ? DataStore.abilities : DataStore.moves;
    const filtered = q
      ? list
          .filter((item) => normalizeJaSearch(item.name).includes(q))
          .sort((a, b) => {
            const na = normalizeJaSearch(a.name);
            const nb = normalizeJaSearch(b.name);
            const aPrefix = na.startsWith(q);
            const bPrefix = nb.startsWith(q);
            if (aPrefix !== bPrefix) return aPrefix ? -1 : 1;
            return na.localeCompare(nb, "ja");
          })
          .slice(0, CONFIG.searchResultLimit)
      : list.slice(0, CONFIG.searchResultLimit);

    const el = $("#search-results");
    if (!filtered.length) {
      el.innerHTML = '<p class="search-empty">該当なし</p>';
      return;
    }
    el.innerHTML = filtered
      .map(
        (item) =>
          `<button type="button" class="search-result-item" data-id="${item.id}"><span>${escapeHtml(item.name)}</span></button>`
      )
      .join("");

    el.querySelectorAll(".search-result-item").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        // X アプリ内ブラウザ等: イベント target がずれても座標上の要素を優先
        const elAt = document.elementFromPoint(e.clientX, e.clientY);
        const hit = elAt && elAt.closest ? elAt.closest(".search-result-item") : null;
        const target = hit || btn;
        const cond = state.conditions.find((c) => c.id === editingRowId);
        if (!cond) return;
        const id = Number(target.dataset.id);
        if (!Number.isFinite(id)) return;
        if (searchKind === "ability") {
          cond.abilityId = id;
          cond.abilityName = DataStore.abilityById.get(id)?.name ?? "";
        } else {
          cond.moveId = id;
          cond.moveName = DataStore.moveById.get(id)?.name ?? "";
        }
        closeSearch();
        renderConditions();
        refreshResults();
      });
    });
  }

  function drawRandomFirstCondition() {
    const kindPool =
      isFullPokedexMode()
        ? [
            ...Array(3).fill("move"),
            ...Array(2).fill("type"),
            ...Array(3).fill("efficacy"),
            ...Array(1).fill("egg"),
          ]
        : [
            ...Array(3).fill("move"),
            ...Array(2).fill("type"),
            ...Array(3).fill("efficacy"),
          ];
    const kind = kindPool[Math.floor(Math.random() * kindPool.length)];

    for (let attempt = 0; attempt < 500; attempt++) {
      const cond = newCondition();
      cond.kind = kind;
      if (cond.kind === "type") {
        const t = DataStore.types[Math.floor(Math.random() * DataStore.types.length)];
        cond.typeId = t.id;
        cond.typeName = t.name;
        cond.op = "has";
      } else if (cond.kind === "egg") {
        const g = DataStore.eggGroups[Math.floor(Math.random() * DataStore.eggGroups.length)];
        cond.eggId = g.id;
        cond.eggName = g.name;
        cond.op = "is";
      } else if (cond.kind === "efficacy") {
        const t = DataStore.types[Math.floor(Math.random() * DataStore.types.length)];
        cond.typeId = t.id;
        cond.typeName = t.name;
        const effKeys = Object.keys(CONFIG.efficacyLabels || {});
        cond.effKey = effKeys[Math.floor(Math.random() * effKeys.length)];
        cond.op = "is";
      } else {
        const m = DataStore.moves[Math.floor(Math.random() * DataStore.moves.length)];
        cond.moveId = m.id;
        cond.moveName = m.name;
        cond.op = "learn";
      }
      const hits = FilterEngine.applyAll(DataStore.pokemon, [cond]);
      const { count, lines } = FilterEngine.countResults(hits);
      if (count <= 50 || lines <= 20) continue;
      return cond;
    }
    return newCondition();
  }

  function updateCheatButtonUI() {
    const btnCheat = $("#btn-cheat");
    if (!btnCheat) return;
    btnCheat.classList.toggle("active", state.answerPreview);
    btnCheat.classList.toggle("cheat-used", state.cheatEverUsed && !state.answerPreview);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function bumpAiToken() {
    state.aiToken += 1;
    return state.aiToken;
  }

  function aiAlive(token) {
    return state.aiMode && state.aiToken === token;
  }

  function setAiLocked(locked) {
    state.aiLocked = locked;
    const screen = $("#screen-game");
    if (screen) screen.classList.toggle("ai-locked", !!locked);
  }

  function updateAiOkButton() {
    const wrap = $("#ai-ok-wrap");
    const btn = $("#btn-ai-ok");
    if (!wrap || !btn) return;
    const show = state.aiMode && state.playerCanAct && !state.duelActive && !state.duelRevealed;
    wrap.hidden = !show;
    const last = state.conditions[state.conditions.length - 1];
    btn.disabled = !show || !last || !FilterEngine.isComplete(last);
  }

  function hideTurnOverlay() {
    const overlay = $("#overlay-turn");
    if (!overlay) return;
    overlay.classList.remove("is-on");
    overlay.setAttribute("aria-hidden", "true");
  }

  function hideThinking() {
    const overlay = $("#overlay-thinking");
    if (!overlay) return;
    overlay.classList.remove("active");
    overlay.setAttribute("aria-hidden", "true");
  }

  function hideRampage() {
    const overlay = $("#overlay-rampage");
    if (!overlay) return;
    overlay.classList.remove("is-on");
    overlay.setAttribute("aria-hidden", "true");
  }

  async function showTurnBanner(who, token) {
    const overlay = $("#overlay-turn");
    const label = $("#turn-label");
    if (!overlay || !label) return;
    label.textContent = who === "player" ? "あなたのターン" : "AIのターン";
    label.className = "turn-label " + (who === "player" ? "turn-label--player" : "turn-label--ai");
    overlay.setAttribute("aria-hidden", "false");
    overlay.classList.add("is-on");
    await sleep(500);
    if (!aiAlive(token)) return;
    await sleep(2000);
    if (!aiAlive(token)) return;
    overlay.classList.remove("is-on");
    await sleep(500);
    if (!aiAlive(token)) return;
    overlay.setAttribute("aria-hidden", "true");
  }

  function fillAiNames(cond) {
    if (cond.kind === "ability") {
      cond.abilityName = DataStore.abilityById.get(cond.abilityId)?.name || "";
    } else if (cond.kind === "move") {
      cond.moveName = DataStore.moveById.get(cond.moveId)?.name || "";
    } else if (cond.kind === "egg") {
      cond.eggName = DataStore.eggById.get(cond.eggId)?.name || "";
    } else if (cond.kind === "type" || cond.kind === "efficacy") {
      if (cond.typeId === "single") cond.typeName = "単タイプ";
      else cond.typeName = DataStore.typeById.get(cond.typeId)?.name || cond.typeName || "";
    }
    return cond;
  }

  async function playAiCondition(choiceCond, token) {
    const row = state.conditions[state.conditions.length - 1];
    if (!row) return;
    const chosen = fillAiNames({ ...choiceCond });

    row.kind = chosen.kind;
    renderConditions();
    await sleep(1500);
    if (!aiAlive(token)) return;

    if (chosen.kind === "type") {
      row.typeId = chosen.typeId;
      row.typeName = chosen.typeName;
    } else if (chosen.kind === "efficacy") {
      row.typeId = chosen.typeId;
      row.typeName = chosen.typeName;
      renderConditions();
      await sleep(1500);
      if (!aiAlive(token)) return;
      row.effKey = chosen.effKey;
    } else if (chosen.kind === "ability") {
      row.abilityId = chosen.abilityId;
      row.abilityName = chosen.abilityName;
    } else if (chosen.kind === "move") {
      row.moveId = chosen.moveId;
      row.moveName = chosen.moveName;
    } else if (chosen.kind === "egg") {
      row.eggId = chosen.eggId;
      row.eggName = chosen.eggName;
    } else if (chosen.kind === "stat") {
      row.statKey = chosen.statKey;
      renderConditions();
      await sleep(1500);
      if (!aiAlive(token)) return;
      row.statValue = chosen.statValue;
    }
    renderConditions();
    await sleep(1500);
    if (!aiAlive(token)) return;

    row.op = chosen.op;
    renderConditions();
    refreshResults();
    await sleep(1500);
  }

  async function showRampage(token) {
    const overlay = $("#overlay-rampage");
    if (!overlay) return;
    overlay.setAttribute("aria-hidden", "false");
    overlay.classList.add("is-on");
    await sleep(3000);
    if (!aiAlive(token)) return;
    overlay.classList.remove("is-on");
    await sleep(200);
    overlay.setAttribute("aria-hidden", "true");
  }

  function currentLines() {
    return FilterEngine.countResults(state.hits).lines;
  }

  async function beginPlayerTurn(token) {
    if (!aiAlive(token)) return;
    if (state.duelActive || state.duelRevealed || currentLines() <= 2) return;
    state.playerCanAct = false;
    setAiLocked(true);
    updateAiOkButton();
    state.conditions.push(newCondition());
    renderConditions();
    const lastRow = $("#conditions-body tr:last-child");
    if (lastRow) lastRow.scrollIntoView({ block: "nearest" });
    await showTurnBanner("player", token);
    if (!aiAlive(token)) return;
    state.playerCanAct = true;
    setAiLocked(false);
    updateAiOkButton();
  }

  async function beginAiTurn(token) {
    if (!aiAlive(token)) return;
    if (state.duelActive || state.duelRevealed || currentLines() <= 2) return;
    state.playerCanAct = false;
    setAiLocked(true);
    updateAiOkButton();
    state.conditions.push(newCondition());
    renderConditions();
    const lastRow = $("#conditions-body tr:last-child");
    if (lastRow) lastRow.scrollIntoView({ block: "nearest" });
    await showTurnBanner("ai", token);
    if (!aiAlive(token)) return;

    let thinkingTimer = setTimeout(() => {
      if (!aiAlive(token)) return;
      const overlay = $("#overlay-thinking");
      overlay.classList.add("active");
      overlay.setAttribute("aria-hidden", "false");
    }, 500);

    const result = await AiBrain.searchAsync(state.hits, {
      allowEgg: isFullPokedexMode(),
      types: DataStore.types,
      chart: DataStore.typeEfficacy,
      isCancelled: () => !aiAlive(token),
    });
    clearTimeout(thinkingTimer);
    hideThinking();
    if (!aiAlive(token) || result.cancelled) return;

    if (!result.choice) {
      await beginPlayerTurn(token);
      return;
    }

    if (result.rampage) {
      await showRampage(token);
      if (!aiAlive(token)) return;
    }

    await playAiCondition(result.choice.cond, token);
    if (!aiAlive(token)) return;

    if (state.duelActive || currentLines() <= 2) {
      setAiLocked(true);
      updateAiOkButton();
      return;
    }
    await beginPlayerTurn(token);
  }

  async function onPlayerOk() {
    if (!state.aiMode || !state.playerCanAct) return;
    const last = state.conditions[state.conditions.length - 1];
    if (!last || !FilterEngine.isComplete(last)) return;
    refreshResults();
    const lines = currentLines();
    if (lines <= 1) return;
    state.playerCanAct = false;
    setAiLocked(true);
    updateAiOkButton();
    if (state.duelActive || lines === 2) return;
    const token = state.aiToken;
    await beginAiTurn(token);
  }

  function startAiMatch() {
    const token = bumpAiToken();
    state.playerCanAct = false;
    setAiLocked(true);
    hideTurnOverlay();
    hideThinking();
    hideRampage();
    updateAiOkButton();
    beginPlayerTurn(token);
  }

  function stopAiMatch() {
    bumpAiToken();
    state.aiMode = false;
    state.playerCanAct = false;
    setAiLocked(false);
    hideTurnOverlay();
    hideThinking();
    hideRampage();
    updateAiOkButton();
    const addBtn = $("#btn-add-condition");
    if (addBtn) addBtn.hidden = false;
  }

  function resetGame({ withRandomFirst = false } = {}) {
    resetDuelState();
    bumpAiToken();
    hideTurnOverlay();
    hideThinking();
    hideRampage();
    if (state.aiMode) {
      state.conditions = withRandomFirst ? [drawRandomFirstCondition()] : [];
    } else if (withRandomFirst) {
      state.conditions = [drawRandomFirstCondition()];
    } else {
      state.conditions = [newCondition()];
    }
    state.hits = [];
    state.answerPreview = false;
    state.cheatEverUsed = false;
    state.prevResultStats = null;
    state.prevConditionSignature = null;
    state.remainingSec = state.timeSec;
    clearDobonStack();
    updateCheatButtonUI();
    showResultStats();
    renderConditions();
    refreshResults();
    const addBtn = $("#btn-add-condition");
    if (addBtn) addBtn.hidden = !!state.aiMode;
    state.playerCanAct = false;
    setAiLocked(!!state.aiMode);
    updateAiOkButton();
  }

  async function startGame(modeKey, modeLabel, { vsAi = false } = {}) {
    showScreen("loading");
    await DataStore.loadMode(modeKey);
    state.modeKey = modeKey;
    state.modeLabel = modeLabel;
    state.aiMode = !!vsAi;
    state.timeSec = Number($("#select-time").value);
    resetGame({ withRandomFirst: setupState.randomFirst });
    const bannerTitle = $("#banner-title");
    if (bannerTitle) bannerTitle.textContent = vsAi ? `${modeLabel}・AI` : modeLabel;
    showScreen("game");
    if (state.aiMode) startAiMatch();
  }

  function populateGenerationSelect() {
    const sel = $("#select-generation");
    sel.innerHTML = DataStore.getGenerationModes()
      .map((m) => `<option value="${m.key}">${escapeHtml(m.label)}</option>`)
      .join("");
  }

  function renderAnswerList({ showShare = false } = {}) {
    const groups = FilterEngine.groupHitsForDisplay(state.hits);
    const el = $("#result-answer");
    el.innerHTML = groups
      .map((names) => `<p class="answer-line">${names.map(formatPokemonName).join("・")}</p>`)
      .join("");
    const wrap = $("#result-answer-wrap");
    if (wrap) wrap.hidden = false;
    const shareBtn = $("#btn-share-x");
    if (shareBtn) shareBtn.hidden = !showShare;
    hideResultStats();
  }

  function hideAnswerList() {
    const wrap = $("#result-answer-wrap");
    if (wrap) wrap.hidden = true;
    const shareBtn = $("#btn-share-x");
    if (shareBtn) shareBtn.hidden = true;
    showResultStats();
  }

  function revealAnswer() {
    stopTimer();
    state.duelActive = false;
    hideDuelUI();
    state.duelRevealed = true;
    state.answerPreview = false;
    state.cheatEverUsed = false;
    updateCheatButtonUI();
    renderAnswerList({ showShare: true });
    $("#btn-reveal").hidden = true;
    // AI対戦中はねらいうち到達後も条件表がロックされたままなので、
    // 解答発表後は通常対戦と同じく除外・条件確認ができるようにする。
    if (state.aiMode) {
      state.playerCanAct = false;
      setAiLocked(false);
      updateAiOkButton();
    }
  }

  function formatConditionForShare(cond) {
    if (cond.kind === "type") {
      if (cond.typeId === "single") {
        const mark = cond.op === "is_single" ? "⭕" : "❌";
        return `単タイプ${mark}`;
      }
      const mark = cond.op === "has" ? "⭕" : "❌";
      return `${cond.typeName}${mark}`;
    }
    if (cond.kind === "ability") {
      const mark = cond.op === "has" ? "⭕" : "❌";
      return `${cond.abilityName}${mark}`;
    }
    if (cond.kind === "move") {
      const mark = cond.op === "learn" ? "⭕" : "❌";
      return `${cond.moveName}${mark}`;
    }
    if (cond.kind === "egg") {
      const mark = cond.op === "is" ? "⭕" : "❌";
      return `${cond.eggName}${mark}`;
    }
    if (cond.kind === "stat") {
      const label = CONFIG.statLabels[cond.statKey] || cond.statKey;
      const mark = cond.op === "gte" ? "↑" : "↓";
      return `${label}${cond.statValue} ${mark}`;
    }
    if (cond.kind === "efficacy") {
      const eff = (CONFIG.efficacyLabels && CONFIG.efficacyLabels[cond.effKey]) || cond.effKey;
      const effForShare = eff.replace(/のみ$/, "");
      const mark = cond.op === "is" ? "⭕" : "❌";
      return `${cond.typeName}${effForShare}${mark}`;
    }
    return "";
  }

  function buildShareText() {
    const url = CONFIG.shareUrl || "https://kurosana.github.io/SnipeShot/";
    const { lines } = FilterEngine.countResults(state.hits);
    const ruleLine = isFullPokedexMode() ? "" : `${state.modeLabel}\n`;
    const intro = `以下を満たすポケモンは${lines}系統だけ！わかるかな？`;
    const footer = "↓ねらいうちゲームで遊ぼう！";
    const conditions = state.conditions
      .filter((c) => !c.excluded && FilterEngine.isComplete(c))
      .map(formatConditionForShare)
      .filter(Boolean);
    const fixedLen =
      ruleLine.length + intro.length + 1 + footer.length + 1 + url.length + 1;
    const budget = TWEET_LIMIT - fixedLen - URL_TWEET_LEN + url.length;
    let condText = conditions.join("\n");
    if (condText.length > budget) {
      const trimmed = condText.slice(0, Math.max(0, budget - 1));
      condText = `${trimmed}……`;
    }
    return `${intro}\n${ruleLine}${condText}\n${footer}\n${url}`.replace(/\n\n/g, "\n");
  }

  function openXShare() {
    const text = buildShareText();
    const shareUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`;
    window.open(shareUrl, "_blank", "noopener,noreferrer");
  }

  function toggleAnswerPreview() {
    const prevPreview = state.answerPreview;
    if (!state.cheatEverUsed) state.cheatEverUsed = true;
    state.answerPreview = !state.answerPreview;
    try {
      if (state.answerPreview) {
        refreshResults({ skipDobon: true });
        renderAnswerList({ showShare: state.duelRevealed });
      } else {
        hideAnswerList();
      }
    } catch (e) {
      console.error(e);
      state.answerPreview = prevPreview;
      if (state.answerPreview) {
        renderAnswerList({ showShare: state.duelRevealed });
      } else {
        hideAnswerList();
      }
      alert("カンニング表示に失敗しました。Ctrl+Shift+R で再読み込みしてください。");
    } finally {
      updateCheatButtonUI();
    }
  }

  function getRulesDetailHtml() {
    return CONFIG.rulesDetailHtml || "";
  }

  function getRulesRulingHtml() {
    return CONFIG.rulesRulingHtml || "";
  }

  function openRulesOverlay(kind) {
    const body = $("#rules-overlay-body");
    const title = $("#rules-overlay-title");
    let html;
    let titleText;
    if (kind === "ruling") {
      html = getRulesRulingHtml();
      titleText = "詳細裁定";
    } else if (kind === "standard") {
      html =
        CONFIG.standardHelpHtml ||
        "<ul><li>ポケモンは全種類</li><li>技は赤緑～チャンピオンズまでのポケットモンスターシリーズのうち、LEGENDS系を抜いたもの。</li><li>特性タイプ種族値タマゴグループは最新情報に準拠</li></ul>";
      titleText = "スタンダード";
    } else {
      html = getRulesDetailHtml();
      titleText = "ヘルプ";
    }
    if (body) {
      body.innerHTML = html;
    }
    if (title) {
      title.textContent = titleText;
    }
    const ov = $("#overlay-rules");
    ov.classList.add("active");
    ov.setAttribute("aria-hidden", "false");
  }

  function closeRulesOverlay() {
    const ov = $("#overlay-rules");
    ov.classList.remove("active");
    ov.setAttribute("aria-hidden", "true");
  }

  function applyTheme(colors) {
    if (!colors) return;
    const root = document.documentElement;
    const map = {
      bg: "--bg",
      btnPrimary: "--btn-primary",
      btnPrimaryHover: "--btn-primary-hover",
      btnSecondary: "--btn-secondary",
      btnSecondaryHover: "--btn-secondary-hover",
      btnPressed: "--btn-pressed",
      text: "--text",
      textMuted: "--text-muted",
      placeholder: "--placeholder",
      border: "--border",
      danger: "--danger",
    };
    Object.entries(map).forEach(([key, cssVar]) => {
      if (colors[key]) root.style.setProperty(cssVar, colors[key]);
    });
  }

  function applyAppConfig(cfg) {
    if (!cfg) return;
    if (cfg.appTitle) {
      CONFIG.appTitle = cfg.appTitle;
      document.title = cfg.appTitle;
      const titleEl = $("#app-title");
      if (titleEl) titleEl.textContent = cfg.appTitle;
    }
    if (cfg.rulesBasicHtml || cfg.rulesDetailHtml || cfg.rulesRulingHtml || cfg.rulesHtml) {
      if (cfg.rulesBasicHtml) CONFIG.rulesBasicHtml = cfg.rulesBasicHtml;
      if (cfg.rulesDetailHtml) CONFIG.rulesDetailHtml = cfg.rulesDetailHtml;
      if (cfg.rulesRulingHtml) CONFIG.rulesRulingHtml = cfg.rulesRulingHtml;
      if (cfg.rulesHtml) CONFIG.rulesHtml = cfg.rulesHtml;
    }
    if (cfg.standardHelpHtml) CONFIG.standardHelpHtml = cfg.standardHelpHtml;
    if (cfg.version) {
      CONFIG.version = cfg.version;
      const verEl = $("#app-version");
      if (verEl) verEl.textContent = cfg.version;
    }
    if (cfg.releaseNotes) {
      CONFIG.releaseNotes = cfg.releaseNotes;
      const notesEl = $("#app-release-notes");
      if (notesEl) {
        notesEl.textContent = cfg.releaseNotes;
        notesEl.hidden = !cfg.releaseNotes.trim();
      }
    }
    applyTheme(cfg.colors);
  }

  async function loadAppConfig() {
    try {
      const res = await fetch("config.json");
      if (!res.ok) return;
      const cfg = await res.json();
      applyAppConfig(cfg);
    } catch (e) {
      console.warn("config.json not loaded", e);
    }
  }

  function verifyFilterEngine() {
    if (typeof FilterEngine?.groupHitsForDisplay === "function") return true;
    alert(
      "js/filter.js が古い可能性があります。Ctrl+Shift+R（スーパーリロード）でページを再読み込みしてください。"
    );
    return false;
  }

  async function init() {
    showScreen("loading");
    try {
      if (!verifyFilterEngine()) {
        showScreen("start");
        return;
      }
      await loadAppConfig();
      await DataStore.init();
      populateGenerationSelect();
      updateRandomFirstUI();
      showScreen("start");
    } catch (e) {
      console.error(e);
      showScreen("start");
      alert("データの読み込みに失敗しました。");
    }
  }

  // --- events ---
  $("#btn-to-setup").addEventListener("click", () => {
    selectSetupMode("standard");
    showScreen("setup");
  });
  $("#btn-back-start").addEventListener("click", () => {
    resetSetupSelection();
    showScreen("start");
  });

  $("#btn-mode-standard").addEventListener("click", () => {
    selectSetupMode("standard");
  });

  $("#btn-standard-help").addEventListener("click", (e) => {
    e.stopPropagation();
    openRulesOverlay("standard");
  });

  $("#btn-mode-gen").addEventListener("click", () => {
    selectSetupMode("gen");
  });

  $("#btn-random-on").addEventListener("click", () => {
    setupState.randomFirst = true;
    updateRandomFirstUI();
  });

  $("#btn-random-off").addEventListener("click", () => {
    setupState.randomFirst = false;
    updateRandomFirstUI();
  });

  $("#btn-start-setup").addEventListener("click", () => {
    const mode = getSelectedGameMode();
    if (mode) startGame(mode.key, mode.label, { vsAi: false });
  });

  $("#btn-ai-battle").addEventListener("click", () => {
    const mode = getSelectedGameMode();
    if (mode) startGame(mode.key, mode.label, { vsAi: true });
  });

  $("#btn-ai-ok").addEventListener("click", () => {
    onPlayerOk();
  });

  $("#btn-add-condition").addEventListener("click", () => {
    state.conditions.push(newCondition());
    renderConditions();
  });

  $("#btn-restart").addEventListener("click", async () => {
    const ok = await confirmDialog("同じルールで初めから遊びますか？");
    if (ok) {
      resetGame({ withRandomFirst: setupState.randomFirst });
      if (state.aiMode) startAiMatch();
    }
  });

  $("#btn-cheat").addEventListener("click", toggleAnswerPreview);

  $("#btn-exit").addEventListener("click", async () => {
    const ok = await confirmDialog("ゲームを終了してスタート画面に戻りますか？");
    if (!ok) return;
    stopAiMatch();
    resetDuelState();
    state.cheatEverUsed = false;
    updateCheatButtonUI();
    clearDobonStack();
    showScreen("start");
  });

  $("#btn-reveal").addEventListener("click", revealAnswer);
  $("#btn-share-x").addEventListener("click", openXShare);

  $("#btn-cancel-duel").addEventListener("click", cancelDuelMode);

  $("#btn-rules-help").addEventListener("click", () => openRulesOverlay("detail"));
  $("#btn-rules-ruling").addEventListener("click", () => openRulesOverlay("ruling"));
  $("#btn-close-rules").addEventListener("click", closeRulesOverlay);
  $("#overlay-rules").addEventListener("click", (e) => {
    if (e.target === $("#overlay-rules")) closeRulesOverlay();
  });

  $("#btn-close-type").addEventListener("click", closeTypePicker);
  $("#overlay-type").addEventListener("click", (e) => {
    if (e.target === $("#overlay-type")) closeTypePicker();
  });

  $("#btn-close-egg").addEventListener("click", closeEggPicker);
  $("#overlay-egg").addEventListener("click", (e) => {
    if (e.target === $("#overlay-egg")) closeEggPicker();
  });

  $("#btn-close-search").addEventListener("click", closeSearch);
  $("#overlay-search").addEventListener("click", (e) => {
    if (e.target === $("#overlay-search")) closeSearch();
  });
  $("#search-input").addEventListener("input", (e) => renderSearchResults(e.target.value));

  $("#dialog-confirm .dialog-backdrop").addEventListener("click", () => {
    $("#dialog-no").click();
  });

  init();
})();
