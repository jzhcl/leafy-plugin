/* SPDX-License-Identifier: MIT */
(function () {
    'use strict'
    var $ = function (id) { return document.getElementById(id) }
    var UI = window.QqUI
    var icon = window.QqIcon
    var esc = UI.esc
    var PAGE_SIZE = 200
    var S = {
        account: { loggedIn: false }, login: { phase: 'idle' }, lastLoginType: 'qq',
        mainTab: 'playlists', subTab: 'user', recTab: 'history',
        groups: { liked: [], created: [], collected: [] }, groupsLoading: false,
        categories: null, cat: '全部', discoverMode: 'cat', searchKeyword: '',
        preview: [], previewOffset: 0, previewMore: false, previewLoading: false,
        current: null, currentGroup: '', selectedKey: '',
        tracks: [], trackQuery: '', offset: 0, hasMore: true, trackLoading: false,
        targets: [], bindings: [], bindingsLoading: false, history: [], historyLoading: false,
        pending: [], expanded: false, drawerHeight: 240, anchorIdx: -1, progress: null,
        targetId: '', bindTargetId: '',
    }
    var targetPicker, bindPicker

    function show(id, on) { $(id).hidden = !on }
    function err(msg) { show('error-bar', Boolean(msg)); $('error-text').textContent = msg || '' }
    function loginErr(msg) { $('login-error').textContent = msg || '' }
    function discoverErr(msg) { $('discover-error').textContent = msg || '' }
    function req(action, payload) {
        return sdk.request(action, payload).then(function (r) {
            if (!r.success) throw new Error(r.error || '请求失败')
            return r.value
        })
    }
    function fmtDate(ms) {
        var d = new Date(ms)
        if (isNaN(d.getTime())) return ''
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    }
    function fmtTime(ms) {
        var d = new Date(ms)
        if (isNaN(d.getTime())) return ''
        return fmtDate(ms) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
    }
    function modeName(mode) { return mode === 'sync' ? '同步' : mode === 'retry' ? '重试' : '导入' }
    function progressTitle(p) {
        return p.mode === 'sync' ? '单向增量同步' : p.mode === 'retry' ? '重试失败歌曲' : '导入歌单'
    }
    function parsePlaylistId(input) {
        var text = String(input || '').trim()
        if (/^\d{6,}$/.test(text)) return text
        var q = text.match(/[?&](?:songlistid|dissid)=(\d{6,})/)
        if (q) return q[1]
        var p = text.match(/playlist[/=](\d{6,})/)
        return p ? p[1] : ''
    }
    function setImg(el, url) {
        if (!el) return
        var src = UI.toAssetUrl(url)
        if (src) { el.src = src; el.hidden = false }
        else { el.removeAttribute('src'); el.hidden = true }
    }
    function decorateIcons() {
        Array.prototype.forEach.call(document.querySelectorAll('[data-icon]'), function (el) {
            el.innerHTML = icon(el.getAttribute('data-icon'), { size: Number(el.getAttribute('data-size')) || 14 })
        })
    }
    function skeleton(kind, n) {
        var row = kind === 'track'
            ? '<div class="sk-track"><span class="sk sk-idx"></span><span class="sk sk-chk"></span><span class="sk sk-cov"></span>' +
              '<span class="sk-lines"><span class="sk sk-line"></span><span class="sk sk-line sm"></span></span></div>'
            : kind === 'card'
                ? '<div class="sk-card"><span class="sk sk-line wide"></span><span class="sk sk-line"></span><span class="sk sk-line sm"></span></div>'
                : '<div class="sk-row"><span class="sk sk-cov"></span><span class="sk-lines">' +
                  '<span class="sk sk-line"></span><span class="sk sk-line sm"></span></span><span class="sk sk-meta"></span></div>'
        var out = ''
        for (var i = 0; i < n; i++) out += row
        return out
    }

    function setMainTab(tab) {
        S.mainTab = tab === 'records' ? 'records' : 'playlists'
        show('view-playlists', S.mainTab === 'playlists')
        show('view-records', S.mainTab === 'records')
        $('tab-playlists').classList.toggle('on', S.mainTab === 'playlists')
        $('tab-records').classList.toggle('on', S.mainTab === 'records')
        closeMenus()
        if (S.mainTab === 'records') { loadHistory(); loadBindings() }
    }
    function setSubTab(tab) {
        S.subTab = tab === 'discover' ? 'discover' : 'user'
        show('sub-view-user', S.subTab === 'user')
        show('sub-view-discover', S.subTab === 'discover')
        $('sub-user').classList.toggle('on', S.subTab === 'user')
        $('sub-discover').classList.toggle('on', S.subTab === 'discover')
        if (S.subTab === 'discover' && !S.preview.length && S.discoverMode === 'cat') { loadCategories(); loadPreview(true) }
    }
    function setRecTab(tab) {
        S.recTab = tab === 'bindings' ? 'bindings' : 'history'
        show('rec-history', S.recTab === 'history')
        show('rec-bindings', S.recTab === 'bindings')
        $('rec-tab-history').classList.toggle('on', S.recTab === 'history')
        $('rec-tab-bindings').classList.toggle('on', S.recTab === 'bindings')
        show('btn-sync-all', S.recTab === 'bindings')
        syncHistoryClearBtn()
    }
    function syncHistoryClearBtn() {
        show('btn-clear-history', S.recTab === 'history' && S.history.length > 0 && !S.historyLoading)
    }

    function renderAccount() {
        var a = S.account, l = S.login || {}, phase = l.phase
        var inQr = !a.loggedIn && (phase === 'waiting' || phase === 'scanned' || phase === 'expired')
        show('acct-guest', !a.loggedIn)
        show('acct-user', Boolean(a.loggedIn && a.user))
        show('user-login', !a.loggedIn)
        show('user-groups', Boolean(a.loggedIn))
        show('qr-box', inQr)
        show('login-choices', !a.loggedIn && !inQr)
        $('btn-cancel-login').textContent = phase === 'expired' ? '重新生成二维码' : '取消'
        $('qr-phase').textContent = phase === 'scanned' ? '已扫码，请在手机确认'
            : phase === 'expired' ? '二维码已过期，请重试' : '等待扫码'
        var qrSrc = l.qrImage || l.qrUrl || ''
        if (qrSrc) $('qr-img').src = qrSrc
        else $('qr-img').removeAttribute('src')
        loginErr(phase === 'error' || phase === 'rejected' ? (l.error || l.message || '登录失败') : '')
        if (a.loggedIn && a.user) {
            var u = a.user
            setImg($('user-avatar'), u.avatarUrl)
            $('user-avatar').title = u.nickname || ''
            $('user-name').textContent = u.nickname || 'QQ音乐用户'
            $('user-name').title = 'QQ 音乐 ID：' + (u.uin || l.uin || '')
            var vip = u.vipStatus === 'vip' ? (u.vipTier === 'svip' ? 'SVIP' : 'VIP') : ''
            show('user-vip', Boolean(vip))
            $('user-vip').textContent = vip
            show('user-vip-expire', false)
        }
    }

    function bindingOf(id) { return S.bindings.find(function (b) { return b.sourceId === id }) }
    function hostPlaylistOf(id) { return S.targets.find(function (p) { return p.id === id }) }
    function plRow(p, group, badge) {
        var key = group + '::' + p.id
        return '<div class="pl-item' + (S.selectedKey === key ? ' sel' : '') + '" data-pid="' + esc(p.id) + '" data-group="' + esc(group) + '">' +
            UI.cover(p.coverUrl) +
            '<span class="name" title="' + esc(p.name) + '">' + esc(p.name) + '</span>' +
            (badge ? '<span class="badge chip sync">' + esc(badge) + '</span>' : '') +
            '<span class="meta">' + (p.trackCount || 0) + '</span></div>'
    }
    function renderUserGroups() {
        if (S.groupsLoading) {
            $('user-groups').innerHTML = [
                ['用户喜欢歌单', 'liked'],
                ['用户创建的歌单', 'created'],
                ['用户收藏的歌单', 'collected'],
            ].map(function (item) {
                return '<div class="grp-title">' + item[0] + '</div>' + skeleton('pl', 3)
            }).join('')
            return
        }
        var g = S.groups
        var groups = [
            ['用户喜欢歌单', 'liked', g.liked || []],
            ['用户创建的歌单', 'created', g.created || []],
            ['用户收藏的歌单', 'collected', g.collected || []],
        ]
        $('user-groups').innerHTML = groups.map(function (item) {
            return '<div class="grp-title">' + item[0] + ' · ' + item[2].length + '</div>' +
                (item[2].length
                    ? item[2].map(function (p) { return plRow(p, item[1], bindingOf(p.id) ? '已同步' : '') }).join('')
                    : '<div class="emp" style="padding:10px">暂无歌单</div>')
        }).join('')
    }

    function renderDiscoverTags() {
        var c = S.categories
        if (!c) return
        $('hot-tags').innerHTML = (c.hot || []).slice(0, 12).map(function (tag) {
            return '<button class="btn chip' + (S.discoverMode === 'cat' && S.cat === tag ? ' on' : '') +
                '" data-cat="' + esc(tag) + '" type="button">' + esc(tag) + '</button>'
        }).join('')
    }
    function renderPreview() {
        $('preview-label').textContent = S.discoverMode === 'search' ? '搜索结果 · ' + (S.preview.length ? S.preview.length + ' 个歌单' : '')
            : S.discoverMode === 'link' ? '链接识别结果'
            : '曲风推荐 · ' + (S.cat || '全部')
        var listEl = $('preview-list')
        var top = listEl.scrollTop
        var body = S.preview.length
            ? S.preview.map(function (p, i) {
                return '<div class="pl-item' + (S.selectedKey === 'discover::' + p.id ? ' sel' : '') +
                    '" data-pidx="' + i + '" data-group="discover">' + UI.cover(p.coverUrl) +
                    '<span class="name" title="' + esc(p.name) + '">' + esc(p.name) + '</span>' +
                    '<span class="meta">' + (p.trackCount || 0) + '</span></div>'
            }).join('')
            : '<div class="emp">' + (S.discoverMode === 'search' ? '没有匹配的歌单' : S.discoverMode === 'link' ? '未识别到歌单' : '正在加载推荐…') + '</div>'
        listEl.innerHTML = body +
            (S.previewMore ? '<button id="btn-preview-more" class="more-row" type="button">加载更多…</button>' : '')
        listEl.scrollTop = top
    }

    function loadCategories() {
        if (S.categories) return Promise.resolve()
        return req('qq:discoverCategories').then(function (c) {
            S.categories = c; renderDiscoverTags()
        }).catch(function (e) { err('加载歌单分类失败：' + String(e.message || e)) })
    }
    function loadPreview(reset) {
        if (S.previewLoading) return
        S.previewLoading = true
        if (reset) $('preview-list').innerHTML = skeleton('pl', 6)
        else {
            var more = $('btn-preview-more')
            if (more) { more.disabled = true; more.textContent = '加载中…' }
        }
        var offset = reset ? 0 : S.previewOffset
        var action = S.discoverMode === 'search' ? 'qq:searchPlaylists' : 'qq:discoverPlaylists'
        var payload = S.discoverMode === 'search'
            ? { keyword: S.searchKeyword, offset: offset, limit: 30 }
            : { cat: S.cat, offset: offset, limit: 30 }
        req(action, payload).then(function (page) {
            var list = (page && page.playlists) || []
            S.preview = reset ? list : S.preview.concat(list)
            S.previewOffset = offset + list.length
            S.previewMore = Boolean(page && page.more && list.length)
            renderPreview()
        }).catch(function (e) { discoverErr(String(e.message || e)) })
          .then(function () { S.previewLoading = false })
    }
    function runDiscoverQuery() {
        discoverErr('')
        var input = $('discover-query').value.trim()
        if (!input) {
            S.discoverMode = 'cat'; S.searchKeyword = ''
            renderDiscoverTags(); loadPreview(true)
            return
        }
        var id = parsePlaylistId(input)
        if (id) {
            req('qq:playlistDetail', { input: input }).then(function (p) {
                S.discoverMode = 'link'; S.preview = [p]; S.previewMore = false; S.previewOffset = 1
                renderPreview(); openPlaylist(p, 'link')
            }).catch(function (e) { discoverErr(String(e.message || e)) })
            return
        }
        S.discoverMode = 'search'; S.searchKeyword = input
        renderDiscoverTags(); loadPreview(true)
    }

    function loadUserGroups() {
        S.groupsLoading = true; renderUserGroups()
        return req('qq:playlists').then(function (g) {
            S.groups = g || { liked: [], created: [], collected: [] }
            renderUserGroups(); loadTargets()
        }).catch(function (e) { err('歌单加载失败：' + String(e.message || e)) })
          .then(function () { S.groupsLoading = false; renderUserGroups() })
    }
    function loadBindings() {
        S.bindingsLoading = true; renderBindings()
        return req('qq:bindings').then(function (list) {
            S.bindings = list || []
            renderBindings(); renderUserGroups()
            if (S.mainTab === 'playlists') refreshSyncBar()
        }).catch(function () {})
          .then(function () { S.bindingsLoading = false; renderBindings() })
    }
    function loadHistory() {
        S.historyLoading = true; renderHistory()
        return req('qq:importHistory').then(function (list) {
            S.history = list || []; renderHistory()
        }).catch(function () {})
          .then(function () { S.historyLoading = false; renderHistory() })
    }
    function loadTargets() {
        return req('qq:hostPlaylists').then(function (list) {
            S.targets = list || []
            targetPicker.setOptions(S.targets)
            bindPicker.setOptions(S.targets)
            if (S.targetId && !hostPlaylistOf(S.targetId)) {
                S.targetId = ''
                targetPicker.setThumb('')
            }
            if (S.bindTargetId && !hostPlaylistOf(S.bindTargetId)) {
                S.bindTargetId = ''
                bindPicker.clear()
                $('btn-bind').disabled = true
            }
            closeMenus(); refreshSyncBar(); renderTray()
        }).catch(function (e) {
            S.targets = []
            targetPicker.setOptions([])
            bindPicker.setOptions([])
            err('目标歌单列表加载失败：' + String(e.message || e))
        })
    }

    function closeMenus() { targetPicker.close(); bindPicker.close() }

    function syncTargetFromInput() {
        var text = targetPicker.query().toLowerCase()
        var hit = text ? S.targets.find(function (p) { return String(p.name || '').toLowerCase() === text }) : null
        S.targetId = hit ? hit.id : ''
        targetPicker.selectedId = S.targetId
        targetPicker.setThumb(hit ? hit.pic : '')
    }
    function targetConfig() {
        if (S.targetId) return { playlistId: S.targetId }
        var pic = S.pending.length ? S.pending[0].song.pic : undefined
        return { name: targetPicker.query() || 'QQ音乐歌单', pic: pic }
    }
    function syncActionButtons() {
        var busy = Boolean(S.progress && S.progress.phase === 'running')
        $('btn-import').disabled = !S.pending.length || busy
        $('btn-import-playlist').disabled = !S.current || busy
    }

    function renderBindings() {
        $('btn-sync-all').disabled = S.bindingsLoading || S.bindings.length === 0
        if (S.bindingsLoading) { $('binding-rows').innerHTML = skeleton('card', 2); return }
        $('binding-rows').innerHTML = S.bindings.length ? S.bindings.map(function (b) {
            var t = hostPlaylistOf(b.targetPlaylistId)
            var name = (t && t.name) || b.targetName || b.targetPlaylistId
            return '<div class="list-card">' +
                '<div class="list-head"><b>' + esc(b.sourceName) + '</b><span class="muted">→ ' + esc(name) + '</span>' +
                '<span class="when grow" style="text-align:right">' + (b.lastSyncAt
                    ? '上次 ' + fmtDate(b.lastSyncAt) + ' · 已记录 ' + (b.seenCount || 0) + ' 首' +
                        (b.lastResult && b.lastResult.skipped ? ' · 跳过 ' + b.lastResult.skipped + ' 首' : '')
                    : '尚无同步记录') + '</span></div>' +
                '<div class="row" style="margin-top:6px"><button class="btn sm" data-sync="' + esc(b.sourceId) + '" type="button">立即同步</button>' +
                '<button class="btn sm danger" data-unbind="' + esc(b.sourceId) + '" type="button">解绑</button></div></div>'
        }).join('') : '<div class="emp">还没有同步绑定。在歌单详情里选择已有 leafy 目标歌单后点「建立」。</div>'
    }
    function renderHistory() {
        syncHistoryClearBtn()
        if (S.historyLoading) { $('history-rows').innerHTML = skeleton('card', 2); return }
        $('history-rows').innerHTML = S.history.length ? S.history.map(function (h) {
            var reasons = h.reasons || []
            var sources = h.sources && h.sources.length
                ? h.sources.map(function (s) { return s.name || s.id }).join('、')
                : h.sourceName
            return '<div class="list-card">' +
                '<div class="list-head"><span class="chip' + (h.failed ? ' fail' : ' sync') + '">' + modeName(h.mode) + '</span>' +
                '<b>' + esc(sources) + '</b><span class="muted">→ ' + esc(h.targetName || h.targetId) + '</span>' +
                '<span class="when grow" style="text-align:right">' + fmtTime(h.at) + '</span></div>' +
                '<div class="list-detail">成功 ' + h.added + ' 首 · 跳过 ' + (h.skipped || 0) + ' 首 · 失败 ' + h.failed + ' 首 · 共 ' + h.total + ' 首</div>' +
                (reasons.length ? '<ul class="reason-list">' + reasons.map(function (r) { return '<li>' + esc(r) + '</li>' }).join('') + '</ul>' : '') +
                (h.failed > 0 ? '<div style="margin-top:7px"><button class="btn sm" data-retry="' + esc(h.id) + '" type="button">重试失败项</button></div>' : '') +
                '</div>'
        }).join('') : '<div class="emp">还没有导入记录</div>'
    }
    function showProgress(p) {
        S.progress = p
        var running = p.phase === 'running'
        show('tray-progress', running)
        show('btn-import-cancel', running)
        show('tray-result', !running)
        syncActionButtons()
        if (running) {
            var pct = p.total > 0 ? Math.round(p.done / p.total * 100) : 0
            $('progress-fill').style.width = pct + '%'
            $('progress-text').textContent = progressTitle(p) + (p.total > 0 ? ' ' + p.done + '/' + p.total : (p.stage === 'fetch' ? ' 拉取歌曲' : ' 准备中'))
            return
        }
        $('result-title').textContent = p.phase === 'done' ? progressTitle(p) + '完成'
            : p.phase === 'cancelled' ? '已取消' : progressTitle(p) + '失败'
        $('result-added').textContent = String(p.added || 0)
        $('result-skipped').textContent = String(p.skipped || 0)
        $('result-failed').textContent = String(p.failed || 0)
        $('result-target').textContent = p.playlistName ? '目标：' + p.playlistName : ''
        $('result-message').textContent = p.message || ''
        var reasons = p.reasons || []
        show('result-reasons', reasons.length > 0)
        $('result-reasons').innerHTML = reasons.map(function (r) { return '<li>' + esc(r) + '</li>' }).join('')
        show('btn-result-retry', Boolean(p.historyId && p.failed > 0 && p.mode !== 'retry'))
        loadBindings(); loadHistory(); loadTargets()
    }

    function songIdentity(song) {
        var id = String(song && song.pluginSongId || '').trim()
        return id ? 'qq:' + id : 'meta:' + String(song && song.name || '') + '::' + String(song && song.singer || '')
    }
    function pendingKey(song) { return songIdentity(song) }
    function pendingGroups() {
        var map = {}
        S.pending.forEach(function (item) {
            if (!map[item.sourceName]) map[item.sourceName] = { name: item.sourceName, count: 0 }
            map[item.sourceName].count++
        })
        return Object.keys(map).map(function (k) { return map[k] })
    }
    function addPending(songs, sourceId, sourceName) {
        var known = {}
        S.pending.forEach(function (item) { known[item.key] = true })
        var added = 0
        ;(songs || []).forEach(function (song) {
            if (!song || !song.pluginSongId) return
            var key = pendingKey(song)
            if (known[key]) return
            known[key] = true
            S.pending.push({ key: key, song: song, sourceId: sourceId, sourceName: sourceName || 'QQ音乐歌单' })
            added++
        })
        renderTray()
        syncTrackRows()
        return added
    }
    function removePendingKey(key) {
        S.pending = S.pending.filter(function (item) { return item.key !== key })
        renderTray()
        syncTrackRows()
    }
    function renderTray() {
        var groups = pendingGroups()
        var n = S.pending.length
        $('tray-count').textContent = n + ' 首'
        $('tray-sources').textContent = groups.length ? '· 来自 ' + groups.length + ' 个歌单' : ''
        $('tray-expanded').classList.toggle('open', S.expanded)
        $('tray-expanded').style.height = S.expanded ? S.drawerHeight + 'px' : '0px'
        show('tray-detail', n > 0)
        $('btn-tray-expand').textContent = S.expanded ? '收起' : '详情'
        $('btn-tray-expand').setAttribute('aria-expanded', S.expanded ? 'true' : 'false')
        $('btn-tray-clear').disabled = n === 0
        syncActionButtons()
        $('tray-detail').innerHTML = S.pending.map(function (item) {
            return '<div class="item">' + UI.cover(item.song.pic) +
                '<span class="label"><strong>' + esc(item.song.name || '') + '</strong>' +
                '<small>' + esc(item.song.singer || '') + ' · ' + esc(item.sourceName) + '</small></span>' +
                UI.iconBtn({ icon: 'x', action: 'remove', value: item.key, label: '移除', danger: true }) + '</div>'
        }).join('')
        updateSummary()
    }

    function openPlaylist(p, group) {
        if (!p) return
        S.current = p
        S.currentGroup = group
        S.selectedKey = group + '::' + p.id
        S.tracks = []; S.trackQuery = ''; S.offset = 0; S.hasMore = true; S.trackLoading = false; S.anchorIdx = -1
        $('track-search').value = ''
        $('track-rows').innerHTML = ''
        setImg($('pl-cover'), p.coverUrl)
        $('pl-name').textContent = p.name || '未命名歌单'
        var meta = [(p.trackCount || 0) + ' 首']
        if (p.creator) meta.push('创建者 ' + p.creator)
        if (p.description) meta.push(p.description.replace(/\s+/g, ' ').slice(0, 80))
        $('pl-meta').textContent = meta.join(' · ')
        show('detail-content', true); show('detail-empty', false)
        Array.prototype.forEach.call(document.querySelectorAll('.pl-item'), function (row) {
            var pid = row.getAttribute('data-pid')
            if (pid == null) {
                var hit = S.preview[Number(row.getAttribute('data-pidx'))]
                pid = hit ? hit.id : ''
            }
            row.classList.toggle('sel', row.getAttribute('data-group') + '::' + pid === S.selectedKey)
        })
        refreshSyncBar()
        syncActionButtons()
        loadTracks(true)
    }
    function refreshSyncBar() {
        var canSync = Boolean(S.current && S.account.loggedIn)
        show('sync-bar', canSync)
        if (!canSync) return
        var b = bindingOf(S.current.id)
        show('sync-none', !b)
        show('sync-bound', Boolean(b))
        show('btn-sync-one', Boolean(b))
        show('btn-unbind', Boolean(b))
        $('btn-bind').disabled = !S.bindTargetId
        if (b) {
            var t = hostPlaylistOf(b.targetPlaylistId)
            $('sync-bound-name').textContent = (t && t.name) || b.targetName || b.targetPlaylistId
            setImg($('sync-bound-img'), (t && t.pic) || '')
        }
    }

    function matchTrack(s) {
        var q = S.trackQuery.trim().toLowerCase()
        if (!q) return true
        return (String(s.name || '') + ' ' + String(s.singer || '')).toLowerCase().indexOf(q) >= 0
    }
    function visibleTrackRows() {
        return Array.prototype.filter.call($('track-rows').querySelectorAll('[data-idx]'), function (row) { return !row.hidden })
    }
    function updateSummary() {
        if (!S.current) return
        var id = String(S.current.id)
        var n = S.pending.filter(function (it) { return String(it.sourceId) === id }).length
        $('selected-count').textContent = '已选 ' + n + ' / 已载入 ' + S.tracks.length + ' 首'
    }
    function syncTrackRows() {
        var byKey = {}
        S.pending.forEach(function (item) { byKey[item.key] = item })
        var curId = S.current ? String(S.current.id) : ''
        Array.prototype.forEach.call($('track-rows').querySelectorAll('[data-idx]'), function (row) {
            var s = S.tracks[Number(row.getAttribute('data-idx'))]
            var item = s ? byKey[pendingKey(s)] : null
            var on = Boolean(item)
            var dup = Boolean(item && String(item.sourceId) !== curId)
            row.classList.toggle('sel', on)
            row.classList.toggle('dup', dup)
            row.setAttribute('aria-checked', on ? 'true' : 'false')
            row.querySelector('input').checked = on
            var tag = row.querySelector('.dup-tag')
            if (tag) {
                tag.hidden = !dup
                if (dup) tag.title = '已在「' + (item.sourceName || '其它歌单') + '」中选择'
            }
        })
        updateSummary()
    }
    function loadTracks(reset) {
        if (S.trackLoading || !S.current) return
        S.trackLoading = true
        if (reset && S.tracks.length === 0) $('track-rows').innerHTML = skeleton('track', 8)
        var offset = S.offset
        req('qq:playlistTracks', { id: S.current.id, offset: offset, limit: PAGE_SIZE }).then(function (page) {
            var songs = (page && page.songs) || []
            var start = S.tracks.length
            if (start === 0) $('track-rows').innerHTML = ''
            for (var i = 0; i < songs.length; i++) {
                var s = songs[i]
                var row = document.createElement('div')
                row.className = 'item clickable'
                row.setAttribute('data-idx', String(start + i))
                row.setAttribute('aria-checked', 'false')
                row.innerHTML = '<span class="idx">' + (start + i + 1) + '</span>' +
                    UI.checkboxHtml({ ariaLabel: s.name || '选择歌曲' }) +
                    UI.cover(s.pic) +
                    '<span class="label"><strong>' + esc(s.name) + '</strong><small>' + esc(s.singer || '') + '</small></span>' +
                    '<span class="dup-tag" hidden>' + icon('check', { size: 10 }) + '已选</span>'
                if (S.trackQuery && !matchTrack(s)) row.hidden = true
                $('track-rows').appendChild(row)
            }
            S.tracks = S.tracks.concat(songs)
            S.offset = offset + songs.length
            S.hasMore = !(page && page.isEnd)
            show('btn-tracks-more', Boolean(S.hasMore))
            $('btn-tracks-more').textContent = '加载更多…（已显示 ' + S.tracks.length + ' 首）'
            syncTrackRows()
        }).catch(function (e) {
            if (S.tracks.length === 0) $('track-rows').innerHTML = ''
            err('读取歌单歌曲失败：' + String(e.message || e))
        }).then(function () { S.trackLoading = false })
    }
    function applyTrackFilter() {
        S.trackQuery = $('track-search').value
        Array.prototype.forEach.call($('track-rows').querySelectorAll('[data-idx]'), function (row) {
            var s = S.tracks[Number(row.getAttribute('data-idx'))]
            row.hidden = s ? !matchTrack(s) : false
        })
    }
    function toggleRows(rows, force) {
        if (!S.current) return
        var sourceId = S.current.id, sourceName = S.current.name
        var keys = {}, removed = {}
        S.pending.forEach(function (item) { keys[item.key] = true })
        rows.forEach(function (row) {
            var s = S.tracks[Number(row.getAttribute('data-idx'))]
            if (!s) return
            var key = pendingKey(s)
            var on = force == null ? !keys[key] : force
            if (on && !keys[key]) {
                S.pending.push({ key: key, song: s, sourceId: sourceId, sourceName: sourceName })
                keys[key] = true
            } else if (!on && keys[key]) {
                delete keys[key]
                removed[key] = true
            }
        })
        if (Object.keys(removed).length) S.pending = S.pending.filter(function (it) { return !removed[it.key] })
        renderTray()
        syncTrackRows()
    }
    function pendingSources() {
        return pendingGroups().map(function (g) {
            var hit = S.pending.find(function (x) { return x.sourceName === g.name })
            return { id: hit && hit.sourceId, name: g.name }
        })
    }
    function startImport(songs, sources, target) {
        if (!songs.length) return
        err('')
        showProgress({ phase: 'running', mode: 'import', stage: 'import', done: 0, total: songs.length, added: 0, failed: 0 })
        req('qq:importStart', { songs: songs, sources: sources, target: target }).then(function () {
            S.pending = []
            renderTray()
        }).catch(function (e) {
            show('tray-progress', false); show('tray-result', false)
            err('导入未启动：' + String(e.message || e))
        })
    }
    function startWholeImport() {
        if (!S.current) return
        err('')
        showProgress({
            phase: 'running', mode: 'import', stage: 'fetch', done: 0, total: 0, added: 0, failed: 0,
            message: '正在拉取整单歌曲…',
        })
        req('qq:importPlaylist', {
            info: {
                id: S.current.id, name: S.current.name, coverUrl: S.current.coverUrl,
                description: S.current.description, creator: S.current.creator,
                tags: S.current.tags, trackCount: S.current.trackCount,
            },
        }).catch(function (e) {
            show('tray-progress', false); show('tray-result', false)
            err('整单导入未启动：' + String(e.message || e))
        })
    }
    function startRetry(historyId) {
        showProgress({ phase: 'running', mode: 'retry', stage: 'import', done: 0, total: 0, added: 0, failed: 0 })
        req('qq:importRetry', { historyId: historyId }).catch(function (e) {
            show('tray-progress', false); show('tray-result', false)
            err('重试未启动：' + String(e.message || e))
        })
    }
    function startSync(sourceId) {
        err('')
        showProgress({
            phase: 'running', mode: 'sync', stage: 'fetch', done: 0, total: 0, added: 0, failed: 0,
            message: sourceId ? '正在同步所选绑定…' : '正在同步全部绑定…',
        })
        req('qq:syncNow', sourceId ? { sourceId: sourceId } : {}).catch(function (e) {
            show('tray-progress', false); show('tray-result', false)
            err('同步未启动：' + String(e.message || e))
        })
    }

    function initDrawerResizer() {
        var handle = $('tray-resizer'), box = $('tray-expanded')
        var startY = 0, startH = 0
        function onMove(e) {
            var max = Math.max(120, window.innerHeight - 200)
            S.drawerHeight = Math.max(100, Math.min(startH + startY - e.clientY, max))
            box.style.height = S.drawerHeight + 'px'
        }
        function onUp() {
            box.classList.remove('dragging')
            document.removeEventListener('mousemove', onMove)
            document.removeEventListener('mouseup', onUp)
        }
        handle.addEventListener('mousedown', function (e) {
            e.preventDefault()
            box.classList.add('dragging')
            startY = e.clientY
            startH = S.drawerHeight
            document.addEventListener('mousemove', onMove)
            document.addEventListener('mouseup', onUp)
        })
    }

    function initPickers() {
        targetPicker = new UI.SelectPicker({
            root: $('target-picker'), input: $('target-input'), toggle: $('target-toggle'),
            menu: $('target-menu'), thumb: $('target-thumb'),
            mode: 'editable', direction: 'up',
            createLabel: function (q) { return '新建：' + q },
            onQuery: syncTargetFromInput,
            onSelect: function (sel) { S.targetId = sel.id; renderTray() },
        })
        bindPicker = new UI.SelectPicker({
            root: $('bind-picker'), input: $('bind-input'), toggle: $('bind-toggle'),
            menu: $('bind-menu'), thumb: $('bind-thumb'),
            mode: 'readonly', direction: 'down',
            onSelect: function (sel) { S.bindTargetId = sel.id; $('btn-bind').disabled = !sel.id },
        })
        $('bind-input').addEventListener('click', function () { bindPicker.open() })
        document.addEventListener('click', function (e) {
            if (!e.target.closest('.picker') && !e.target.closest('.picker-menu')) closeMenus()
        })
        window.addEventListener('resize', closeMenus)
    }

    function bindEvents() {
        $('btn-dismiss-err').addEventListener('click', function () { err('') })
        $('tab-playlists').addEventListener('click', function () { setMainTab('playlists') })
        $('tab-records').addEventListener('click', function () { setMainTab('records') })
        Array.prototype.forEach.call(document.querySelectorAll('[data-sub]'), function (tab) {
            tab.addEventListener('click', function () { setSubTab(tab.getAttribute('data-sub')) })
        })
        Array.prototype.forEach.call(document.querySelectorAll('[data-rec]'), function (tab) {
            tab.addEventListener('click', function () { setRecTab(tab.getAttribute('data-rec')) })
        })
        function startLogin(type) {
            S.lastLoginType = type
            loginErr('')
            S.login = { phase: 'waiting', type: type }
            renderAccount()
            req('qq:loginStart', { type: type }).catch(function (e) { loginErr(String(e.message || e)) })
        }
        $('btn-cancel-login').addEventListener('click', function () {
            var action = S.login.phase === 'expired' ? 'qq:loginStart' : 'qq:loginCancel'
            var payload = action === 'qq:loginStart' ? { type: S.lastLoginType } : {}
            req(action, payload).catch(function (e) { loginErr(String(e.message || e)) })
        })
        ;['qq', 'wx'].forEach(function (type) {
            $('btn-login-' + type).addEventListener('click', function () { setSubTab('user'); startLogin(type) })
            $('btn-login-' + type + '-main').addEventListener('click', function () { startLogin(type) })
        })
        $('btn-logout').addEventListener('click', function () {
            req('qq:logout').then(function () {
                S.account = { loggedIn: false }; S.login = { phase: 'idle' }
                S.groups = { liked: [], created: [], collected: [] }
                S.bindings = []; S.history = []; S.current = null; S.tracks = []; S.selectedKey = ''
                S.bindTargetId = ''
                bindPicker.clear(); $('btn-bind').disabled = true
                show('detail-content', false); show('detail-empty', true)
                renderAccount(); loadTargets(); setMainTab('playlists'); setSubTab('user')
            }).catch(function (e) { err('退出失败：' + String(e.message || e)) })
        })
        $('user-groups').addEventListener('click', function (e) {
            var item = e.target.closest('[data-group][data-pid]')
            if (!item) return
            var group = item.getAttribute('data-group')
            openPlaylist((S.groups[group] || []).find(function (x) { return x.id === item.getAttribute('data-pid') }), group)
        })
        $('preview-list').addEventListener('click', function (e) {
            if (e.target.closest('#btn-preview-more')) { loadPreview(false); return }
            var item = e.target.closest('[data-pidx]')
            if (item) openPlaylist(S.preview[Number(item.getAttribute('data-pidx'))], 'discover')
        })
        $('hot-tags').addEventListener('click', function (e) {
            var btn = e.target.closest('[data-cat]')
            if (!btn) return
            var cat = btn.getAttribute('data-cat')
            if (S.discoverMode === 'cat' && S.cat === cat) S.cat = '全部'
            else { S.cat = cat; S.discoverMode = 'cat'; $('discover-query').value = '' }
            discoverErr(''); renderDiscoverTags(); loadPreview(true)
        })
        $('btn-discover-search').addEventListener('click', runDiscoverQuery)
        $('discover-query').addEventListener('keydown', function (e) { if (e.key === 'Enter') runDiscoverQuery() })
        $('btn-bind').addEventListener('click', function () {
            if (!S.current) return
            var target = hostPlaylistOf(S.bindTargetId)
            if (!target) { err('请先选择已有目标歌单'); return }
            err('')
            req('qq:bindSync', {
                sourceId: S.current.id, sourceName: S.current.name,
                targetPlaylistId: target.id, targetName: target.name,
            }).then(loadBindings).catch(function (e) { err('绑定失败：' + String(e.message || e)) })
        })
        $('btn-unbind').addEventListener('click', function () {
            if (!S.current) return
            req('qq:unbindSync', { sourceId: S.current.id }).then(loadBindings)
                .catch(function (e) { err('解绑失败：' + String(e.message || e)) })
        })
        $('btn-sync-one').addEventListener('click', function () { if (S.current) startSync(S.current.id) })
        $('btn-sync-all').addEventListener('click', function () { startSync('') })
        $('binding-rows').addEventListener('click', function (e) {
            var sync = e.target.closest('[data-sync]')
            if (sync) { startSync(sync.getAttribute('data-sync')); return }
            var unbind = e.target.closest('[data-unbind]')
            if (unbind) {
                req('qq:unbindSync', { sourceId: unbind.getAttribute('data-unbind') })
                    .then(loadBindings).catch(function (e) { err('解绑失败：' + String(e.message || e)) })
            }
        })
        $('history-rows').addEventListener('click', function (e) {
            var btn = e.target.closest('[data-retry]')
            if (btn) startRetry(btn.getAttribute('data-retry'))
        })
        $('btn-clear-history').addEventListener('click', function () {
            req('qq:clearHistory').then(loadHistory)
                .catch(function (e) { err('清除记录失败：' + String(e.message || e)) })
        })
        $('track-search').addEventListener('input', applyTrackFilter)
        $('track-rows').addEventListener('click', function (e) {
            var row = e.target.closest('[data-idx]')
            if (!row) return
            e.preventDefault()
            var vis = visibleTrackRows()
            var pos = vis.indexOf(row)
            if (e.shiftKey) {
                if (pos < 0) return
                var anchorPos = S.anchorIdx >= 0
                    ? vis.findIndex(function (r) { return Number(r.getAttribute('data-idx')) === S.anchorIdx })
                    : -1
                if (anchorPos < 0) anchorPos = pos
                toggleRows(vis.slice(Math.min(anchorPos, pos), Math.max(anchorPos, pos) + 1), true)
                return
            }
            toggleRows([row])
            S.anchorIdx = Number(row.getAttribute('data-idx'))
        })
        document.addEventListener('keydown', function (e) {
            if (!(e.ctrlKey || e.metaKey) || String(e.key || '').toLowerCase() !== 'a') return
            var t = e.target
            if (t && t.closest && t.closest('input[type=text], input[type=search], textarea, [contenteditable]')) return
            if (S.mainTab !== 'playlists' || !S.current) return
            var vis = visibleTrackRows()
            if (!vis.length) return
            e.preventDefault()
            toggleRows(vis, true)
            S.anchorIdx = Number(vis[vis.length - 1].getAttribute('data-idx'))
        })
        $('btn-select-visible').addEventListener('click', function () { toggleRows(visibleTrackRows(), true) })
        $('btn-invert').addEventListener('click', function () { toggleRows(visibleTrackRows()) })
        $('btn-clear').addEventListener('click', function () {
            if (!S.current) return
            var id = String(S.current.id)
            S.pending = S.pending.filter(function (it) { return it.sourceId !== id })
            renderTray(); syncTrackRows()
        })
        $('btn-tracks-more').addEventListener('click', function () { loadTracks(false) })

        function removePending(e) {
            var btn = e.target.closest('[data-remove]')
            if (btn) removePendingKey(btn.getAttribute('data-remove'))
        }
        $('tray-detail').addEventListener('click', removePending)
        $('btn-tray-expand').addEventListener('click', function () { S.expanded = !S.expanded; renderTray() })
        $('btn-tray-clear').addEventListener('click', function () { S.pending = []; renderTray(); syncTrackRows() })
        $('btn-import').addEventListener('click', function () {
            if (!S.pending.length) return
            startImport(S.pending.map(function (item) { return item.song }), pendingSources(), targetConfig())
        })
        $('btn-import-playlist').addEventListener('click', startWholeImport)
        $('btn-import-cancel').addEventListener('click', function () { req('qq:importCancel').catch(function () {}) })
        $('btn-result-retry').addEventListener('click', function () {
            if (S.progress && S.progress.historyId) startRetry(S.progress.historyId)
        })
        $('btn-result-close').addEventListener('click', function () { show('tray-result', false) })
        initDrawerResizer()
    }

    UI.applyTheme()
    window.addEventListener('message', function (e) {
        if (e.data && e.data.type === 'lv:theme') UI.applyTheme()
    })
    decorateIcons()
    $('pl-cover-wrap').insertAdjacentHTML('afterbegin', UI.discPlaceholder())
    $('sync-bound-cover').insertAdjacentHTML('afterbegin', UI.discPlaceholder())
    $('user-avatar').addEventListener('error', function () { this.style.visibility = 'hidden' })
    $('user-avatar').addEventListener('load', function () { this.style.visibility = 'visible' })
    initPickers()
    bindEvents()

    sdk.on('qq:loginState', function (l) {
        S.login = l || { phase: 'idle' }
        if (S.login.type) S.lastLoginType = S.login.type
        if (S.login.phase === 'success') { setMainTab('playlists'); setSubTab('user') }
        else if (S.login.phase === 'idle') { loadTargets(); setMainTab('playlists'); setSubTab('user') }
        renderAccount()
    })
    sdk.on('qq:accountUpdated', function (p) {
        p = p || {}
        S.account = { loggedIn: Boolean(p.account), user: p.account }
        renderAccount()
        if (S.account.loggedIn) Promise.all([loadUserGroups(), loadBindings(), loadHistory()])
        else loadTargets()
        if (p.accountError) err(p.accountError)
    })
    sdk.on('qq:importProgress', showProgress)

    renderAccount(); renderTray(); setMainTab('playlists'); setSubTab('user'); setRecTab('history')
    loadTargets()
    req('qq:getStatus').then(function (s) {
        S.account = s.account || { loggedIn: false }
        S.login = s.login || { phase: 'idle' }
        if (S.login.type) S.lastLoginType = S.login.type
        renderAccount()
        if (S.account.loggedIn) Promise.all([loadUserGroups(), loadBindings(), loadHistory()])
    }).catch(function (e) { err(String(e.message || e)) })
})()
