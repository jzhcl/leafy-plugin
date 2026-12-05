/**
 * QQ音乐设置页
 * ------------------------------------------------------------------
 * 只做「发消息 + 渲染」：网络、cookie、轮询全在后端（src/client）。
 * 后端推状态会丢（视图未挂载时 lp.ui.send 直接丢弃），所以挂载后必须
 * 主动拉一次 `qq:getStatus` —— 推送和快照两条路都要有。
 */
(function () {
    'use strict'

    var el = {
        account: document.getElementById('account'),
        qrImg: document.getElementById('qrImg'),
        qrRefresh: document.getElementById('qrRefresh'),
        qrTitle: document.getElementById('qrTitle'),
        qrSub: document.getElementById('qrSub'),
        qrHint: document.getElementById('qrHint'),
        avatar: document.getElementById('avatar'),
        avatarFallback: document.getElementById('avatarFallback'),
        nickname: document.getElementById('nickname'),
        vipBadge: document.getElementById('vipBadge'),
        uid: document.getElementById('uid'),
        error: document.getElementById('error'),
        allowTrialItem: document.getElementById('allowTrialItem'),
        loginQqBtn: document.getElementById('loginQqBtn'),
        loginWxBtn: document.getElementById('loginWxBtn'),
        cancelBtn: document.getElementById('cancelBtn'),
        logoutBtn: document.getElementById('logoutBtn'),
        // 歌单
        plGuest: document.getElementById('plGuest'),
        plGuestHint: document.getElementById('plGuestHint'),
        plList: document.getElementById('plList'),
        plDetail: document.getElementById('plDetail'),
        plRefresh: document.getElementById('plRefresh'),
        plBack: document.getElementById('plBack'),
        plTitle: document.getElementById('plTitle'),
        plMeta: document.getElementById('plMeta'),
        plSelectAll: document.getElementById('plSelectAll'),
        plTracks: document.getElementById('plTracks'),
        plSummary: document.getElementById('plSummary'),
        plTarget: document.getElementById('plTarget'),
        plImport: document.getElementById('plImport'),
        plProgress: document.getElementById('plProgress'),
        plBar: document.getElementById('plBar'),
        plProgressText: document.getElementById('plProgressText'),
        plCancel: document.getElementById('plCancel'),
    }

    /** 上一次用的扫码方式，刷新二维码时沿用 */
    var lastType = 'qq'
    var settings = { allowTrial: true }

    function setPanel(state) {
        el.account.setAttribute('data-state', state)
    }

    function setError(text) {
        if (!text) {
            el.error.classList.add('hidden')
            el.error.textContent = ''
            return
        }
        el.error.textContent = text
        el.error.classList.remove('hidden')
    }

    function renderSettings(next) {
        if (!next) return
        settings = { allowTrial: next.allowTrial !== false }
        el.allowTrialItem.setAttribute('aria-checked', settings.allowTrial ? 'true' : 'false')
    }

    function renderAccount(account, fallbackUin) {
        if (!account && !fallbackUin) return false
        setPanel('user')

        var name = (account && account.nickname) || 'QQ音乐用户'
        var uin = (account && account.uin) || fallbackUin || ''
        el.nickname.textContent = name

        var vipText = ''
        if (account && account.vipStatus === 'vip') {
            vipText = account.vipTier === 'svip' ? 'SVIP' : 'VIP'
        }
        el.vipBadge.textContent = vipText
        el.vipBadge.classList.toggle('hidden', !vipText)

        el.uid.textContent = uin ? 'QQ音乐 ID：' + uin : ''

        var avatarUrl = account && account.avatarUrl
        if (avatarUrl) {
            el.avatar.src = avatarUrl
            el.avatar.classList.remove('hidden')
            el.avatarFallback.classList.add('hidden')
        } else {
            el.avatar.classList.add('hidden')
            el.avatarFallback.classList.remove('hidden')
            el.avatarFallback.textContent = (name || 'Q').slice(0, 1)
        }
        return true
    }

    var QR_TEXT = {
        qq: {
            title: '打开手机 QQ 扫一扫',
            sub: '扫码后在手机上确认登录',
        },
        wx: {
            title: '打开微信扫一扫',
            sub: '扫码后在微信里确认授权',
        },
    }

    /**
     * 渲染登录态。约定：能渲染出账号就切 user 态，否则按 phase 落到 guest / qr。
     * 不在这里做「谁优先」，由调用方（bootstrap / 推送）决定。
     */
    function renderLogin(login) {
        var state = (login && login.phase) || 'idle'
        var type = (login && login.type) || lastType
        if (type === 'qq' || type === 'wx') lastType = type

        if (state === 'waiting' || state === 'scanned' || state === 'expired') {
            setPanel('qr')
            var text = QR_TEXT[lastType]
            el.qrTitle.textContent = text.title
            el.qrSub.textContent = text.sub

            var src = login.qrImage || login.qrUrl || ''
            if (src) el.qrImg.src = src

            el.qrRefresh.classList.toggle('hidden', state !== 'expired')
            if (state === 'scanned') {
                el.qrHint.textContent = login.message || '已扫码，请在手机上确认'
            } else if (state === 'expired') {
                el.qrHint.textContent = login.message || '二维码已失效'
            } else {
                el.qrHint.textContent = '等待扫码…'
            }
            return
        }

        if (state === 'error') {
            setPanel('guest')
            setError(login.error || login.message || '登录失败，请重试')
            return
        }

        // 用户主动拒绝：留在 guest 卡（两个扫码按钮就是重试入口），并明确告知
        if (state === 'rejected') {
            setPanel('guest')
            setError((login.message || '你已取消授权') + '，可重新扫码')
            return
        }

        // success 由调用方用账号信息渲染；这里绝不能退回 guest（那看起来就像「又回到扫码」）
        if (state === 'success') return

        setPanel('guest')
    }

    function bootstrap() {
        plShow('guest')
        return lpView
            .request('qq:getStatus')
            .then(function (snap) {
                renderSettings(snap && snap.settings)
                setError('')
                if (renderAccount(snap && snap.account)) {
                    loadPlaylists(snap.account.uin)
                    return
                }
                // 已登录但账号资料没拿到：按 uin 兜底，别退回扫码态
                // 歌单只靠本地凭据里的 uin（qq:playlists → fetchUserPlaylists），不依赖账号资料
                if (snap && snap.login && snap.login.phase === 'success' && snap.login.uin) {
                    renderAccount(null, snap.login.uin)
                    loadPlaylists(snap.login.uin)
                    return
                }
                renderLogin(snap && snap.login)
            })
            .catch(function (e) {
                setPanel('guest')
                setError('读取状态失败：' + (e && e.message ? e.message : e))
            })
    }

    function startLogin(type) {
        setError('')
        lastType = type
        setPanel('qr')
        el.qrTitle.textContent = QR_TEXT[type].title
        el.qrSub.textContent = QR_TEXT[type].sub
        el.qrHint.textContent = '正在生成二维码…'
        el.qrRefresh.classList.add('hidden')

        lpView
            .request('qq:loginStart', { type: type })
            .then(function (state) {
                renderLogin(state)
                if (state && state.phase === 'error') setError(state.error || '获取二维码失败')
            })
            .catch(function (e) {
                setPanel('guest')
                setError('获取二维码失败：' + (e && e.message ? e.message : e))
            })
    }

    function cancelLogin() {
        lpView
            .request('qq:loginCancel')
            .then(function (snap) {
                setPanel('guest')
                setError('')
                if (snap) renderSettings(snap.settings)
            })
            .catch(function () {
                setPanel('guest')
            })
    }

    function logout() {
        lpView
            .request('qq:logout')
            .then(function (snap) {
                setPanel('guest')
                setError('')
                pl.list = []
                pl.current = null
                pl.songs = []
                pl.selected = {}
                pl.loading = false
                pl.loadedUin = null
                // 让退出前发出的那次请求（如果还在飞）作废，别把旧账号歌单渲染回来
                pl.seq++
                plShow('guest')
                if (snap) renderSettings(snap.settings)
            })
            .catch(function (e) {
                setError('退出登录失败：' + (e && e.message ? e.message : e))
            })
    }

    function toggleTrial() {
        var next = !settings.allowTrial
        // 乐观更新 + 失败回滚
        renderSettings({ allowTrial: next })
        lpView
            .request('qq:setSettings', { allowTrial: next })
            .then(function (saved) {
                renderSettings(saved)
            })
            .catch(function (e) {
                renderSettings({ allowTrial: !next })
                setError('保存设置失败：' + (e && e.message ? e.message : e))
            })
    }

    function detectTheme() {
        var fill = getComputedStyle(document.documentElement).getPropertyValue('--color-fill').trim()
        var rgb = /^#?([0-9a-f]{6})$/i.exec(fill.replace('#', '#'))
        var dark = false
        if (rgb) {
            var n = parseInt(rgb[1], 16)
            var r = (n >> 16) & 255
            var g = (n >> 8) & 255
            var b = n & 255
            dark = (r * 299 + g * 587 + b * 114) / 1000 < 128
        }
        document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
    }

    el.loginQqBtn.addEventListener('click', function () {
        startLogin('qq')
    })
    el.loginWxBtn.addEventListener('click', function () {
        startLogin('wx')
    })
    el.qrRefresh.addEventListener('click', function () {
        startLogin(lastType)
    })
    el.cancelBtn.addEventListener('click', cancelLogin)
    el.logoutBtn.addEventListener('click', logout)
    el.allowTrialItem.addEventListener('click', toggleTrial)

    // ---- 我的歌单 ----
    /**
     * loadedUin：已经拉到的是哪个账号的歌单（null = 一次都没拉过）。
     * 登录成功会连推 loginState(success) + accountUpdated 两条，靠 loading + loadedUin
     * 去重，不然每登录一次打两遍接口；seq 用来让 logout 之后迟到的响应失效。
     */
    var pl = {
        list: [],
        current: null,
        songs: [],
        selected: {},
        importing: false,
        loading: false,
        loadedUin: null,
        seq: 0,
    }

    function plShow(which) {
        el.plGuest.classList.toggle('hidden', which !== 'guest')
        el.plList.classList.toggle('hidden', which !== 'list')
        el.plDetail.classList.toggle('hidden', which !== 'detail')
        // 导入中只留进度：歌单/曲目列表全部收起
        el.plProgress.classList.toggle('hidden', which !== 'importing')
        el.plRefresh.classList.toggle('hidden', which === 'guest' || which === 'importing')
    }

    function esc(text) {
        return String(text == null ? '' : text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
    }

    function renderPlaylists() {
        if (!pl.list.length) {
            el.plList.innerHTML =
                '<div class="item item--static"><span class="item-hint">这个账号下没有歌单</span></div>'
            plShow('list')
            return
        }

        var html = pl.list
            .map(function (p) {
                var cover = p.coverUrl
                    ? '<img class="pl-cover" src="' + esc(p.coverUrl) + '" alt="">'
                    : '<span class="pl-cover"></span>'
                return (
                    '<button class="item pl-row" type="button" data-pid="' +
                    esc(p.id) +
                    '"><span class="check hidden"></span>' +
                    cover +
                    '<span class="item-label"><span class="item-name">' +
                    esc(p.name) +
                    '</span><span class="item-hint">' +
                    p.trackCount +
                    ' 首</span></span>' +
                    '<span class="btn btn--sm" data-quick="1">导入</span></button>'
                )
            })
            .join('')

        el.plList.innerHTML = html
        plShow('list')
    }

    /**
     * 拉当前账号的歌单。
     * @param uin   只用来判断「是不是同一个账号」，接口实际按本地凭据取
     * @param force 手动刷新时为 true，跳过去重
     */
    function loadPlaylists(uin, force) {
        var who = String(uin || '')
        if (pl.loading) return
        // 同一账号只拉一次；uin 未知（'' ）视为同一个，别因为先到的是空 uin 就重拉
        if (!force && pl.loadedUin !== null && (pl.loadedUin === who || !pl.loadedUin || !who)) return

        var tag = ++pl.seq
        pl.loading = true
        el.plGuestHint.textContent = '读取中…'
        return lpView
            .request('qq:playlists')
            .then(function (list) {
                if (tag !== pl.seq) return
                pl.loading = false
                pl.loadedUin = who
                pl.list = Array.isArray(list) ? list : []
                el.plGuestHint.textContent = ''
                renderPlaylists()
            })
            .catch(function (e) {
                if (tag !== pl.seq) return
                pl.loading = false
                plShow('guest')
                el.plGuestHint.textContent = ''
                setError('读取歌单失败：' + (e && e.message ? e.message : e))
            })
    }

    /**
     * 列表缩略图：mapper 给的是 300x300 专辑图（约 21KB），行内只要 32px。
     * QQ 封面 CDN 只认固定尺寸（实测 68/90/120/150/300/500/800 可用，60 会 404），
     * 取 68x68（约 2KB），省 90% 流量。
     */
    function coverThumb(url) {
        var src = String(url || '')
        return src ? src.replace('R300x300', 'R68x68') : ''
    }

    function trackRow(song, index) {
        var singer = (song.singer || [])
            .map(function (x) {
                return x && x.name
            })
            .join(' / ')
        var checked = pl.selected[song.id] ? 'true' : 'false'
        var thumb = coverThumb(song.pic)
        var cover = thumb
            ? '<img class="track-cover" loading="lazy" decoding="async" src="' + esc(thumb) + '" alt="">'
            : '<span class="track-cover"></span>'
        return (
            '<button class="track" type="button" data-tid="' +
            esc(song.id) +
            '" aria-checked="' +
            checked +
            '"><span class="check"></span>' +
            cover +
            '<span class="track-name">' +
            esc(song.name) +
            '</span><span class="track-sub">' +
            esc(singer) +
            '</span></button>'
        )
    }

    function renderTracks() {
        el.plTracks.innerHTML = pl.songs.length
            ? pl.songs.map(trackRow).join('')
            : '<div class="item item--static"><span class="item-hint">这个歌单没有可导入的歌曲</span></div>'
        updateSummary()
    }

    function updateSummary() {
        var count = Object.keys(pl.selected).length
        el.plSummary.textContent = count ? '已选 ' + count + ' 首' : '未选择歌曲（默认导入全部）'
        el.plImport.disabled = pl.importing || pl.songs.length === 0
    }

    function openDetail(playlist) {
        pl.current = playlist
        pl.songs = []
        pl.selected = {}
        el.plTitle.textContent = playlist.name
        el.plMeta.textContent = '读取中…'
        el.plTracks.innerHTML = ''
        el.plImport.disabled = true
        plShow('detail')
        loadHostPlaylists(playlist.name)

        lpView
            .request('qq:playlistTracks', { id: playlist.id, offset: 0, limit: 300 })
            .then(function (page) {
                pl.songs = (page && page.songs) || []
                el.plMeta.textContent =
                    (page && page.total ? page.total : pl.songs.length) + ' 首' + (page && page.hasMore ? '（已载入前 300 首）' : '')
                renderTracks()
            })
            .catch(function (e) {
                el.plMeta.textContent = ''
                el.plTracks.innerHTML =
                    '<div class="item item--static"><span class="item-hint">读取失败：' +
                    esc(e && e.message ? e.message : e) +
                    '</span></div>'
            })
    }

    function loadHostPlaylists(defaultName) {
        lpView
            .request('qq:hostPlaylists')
            .then(function (list) {
                var options = ['<option value="">新建歌单「' + esc(defaultName || 'QQ音乐歌单') + '」</option>']
                ;(list || []).forEach(function (p) {
                    options.push('<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>')
                })
                el.plTarget.innerHTML = options.join('')
            })
            .catch(function () {
                el.plTarget.innerHTML = '<option value="">新建歌单</option>'
            })
    }

    function startImport(songs, whole) {
        if (pl.importing || !songs.length) return
        pl.importing = true
        el.plImport.disabled = true
        el.plCancel.classList.remove('hidden')
        el.plBar.style.width = '0%'
        // 先落文字再显示：否则会有一帧「只有进度条、没有文字」
        el.plProgressText.textContent = '准备导入 ' + songs.length + ' 首…'
        plShow('importing')

        var targetId = el.plTarget.value
        var payload = {
            songs: songs,
            whole: !!whole,
            source: pl.current
                ? { id: pl.current.id, name: pl.current.name, trackCount: pl.current.trackCount }
                : undefined,
        }
        if (targetId) payload.playlistId = targetId
        else {
            payload.name = pl.current ? pl.current.name : 'QQ音乐歌单'
            // 新建歌单要带上源歌单封面，否则宿主里就是空图
            if (pl.current && pl.current.coverUrl) payload.pic = pl.current.coverUrl
        }

        lpView
            .request('qq:importStart', payload)
            .then(function (result) {
                // 进度由后端推送，这里只兜底收尾（失败时 request 会 reject）
                if (result && result.phase) renderImportProgress(result)
            })
            .catch(function (e) {
                pl.importing = false
                updateSummary()
                el.plProgressText.textContent = '导入失败：' + (e && e.message ? e.message : e)
            })
    }

    function renderImportProgress(p) {
        var percent = p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0
        el.plBar.style.width = percent + '%'

        if (p.phase === 'running') {
            el.plProgressText.textContent = p.done + ' / ' + p.total + '（成功 ' + p.added + '，失败 ' + p.failed + '）'
            return
        }

        el.plProgressText.textContent = p.message || (p.phase === 'done' ? '导入完成' : '导入结束')
        el.plCancel.classList.add('hidden')
        pl.importing = false

        // 失败原因留在页面上的错误行，进度条只闪一下看不清
        if (p.phase === 'error') setError('导入失败：' + (p.message || '未知原因'))
        else if (p.phase === 'done' && p.failed > 0) setError('导入完成但部分失败：' + p.message)
        else setError('')

        updateSummary()
        setTimeout(function () {
            if (!pl.importing) plShow(pl.list.length ? 'list' : 'guest')
        }, 1200)
    }

    el.plRefresh.addEventListener('click', function () {
        if (pl.current && !el.plDetail.classList.contains('hidden')) openDetail(pl.current)
        else loadPlaylists(null, true)
    })
    el.plBack.addEventListener('click', function () {
        plShow('list')
    })
    el.plSelectAll.addEventListener('click', function () {
        var all = Object.keys(pl.selected).length === pl.songs.length && pl.songs.length > 0
        pl.selected = {}
        if (!all) {
            pl.songs.forEach(function (s) {
                pl.selected[s.id] = true
            })
        }
        renderTracks()
    })
    el.plImport.addEventListener('click', function () {
        var picked = pl.songs.filter(function (s) {
            return pl.selected[s.id]
        })
        startImport(picked.length ? picked : pl.songs, false)
    })
    el.plCancel.addEventListener('click', function () {
        lpView.request('qq:importCancel').catch(function () {})
    })

    // 外链交给后端用系统浏览器打开（iframe 里 target=_blank 会被沙箱拦掉）
    document.addEventListener('click', function (event) {
        var link = event.target.closest && event.target.closest('.about-link')
        if (!link) return
        event.preventDefault()
        var url = link.getAttribute('data-url') || link.getAttribute('href') || ''
        lpView.request('qq:openExternal', { url: url }).catch(function (e) {
            setError('打开链接失败：' + (e && e.message ? e.message : e))
        })
    })

    el.plList.addEventListener('click', function (event) {
        var row = event.target.closest('[data-pid]')
        if (!row) return
        var id = row.getAttribute('data-pid')
        var playlist = pl.list.filter(function (p) {
            return p.id === id
        })[0]
        if (!playlist) return

        // 行尾「导入」= 整单直导；点行其他位置 = 进详情挑歌
        if (event.target.closest('[data-quick]')) {
            el.plBar.style.width = '0%'
            el.plProgressText.textContent = '正在读取歌单…'
            plShow('importing')
            el.plCancel.classList.add('hidden')
            pl.current = playlist
            pl.selected = {}
            lpView
                .request('qq:playlistTracks', { id: playlist.id, offset: 0, limit: 300 })
                .then(function (page) {
                    pl.songs = (page && page.songs) || []
                    loadHostPlaylists(playlist.name)
                    startImport(pl.songs, true)
                })
                .catch(function (e) {
                    el.plProgressText.textContent = '读取失败：' + (e && e.message ? e.message : e)
                })
            return
        }
        openDetail(playlist)
    })

    el.plTracks.addEventListener('click', function (event) {
        var row = event.target.closest('[data-tid]')
        if (!row) return
        var id = row.getAttribute('data-tid')
        if (pl.selected[id]) delete pl.selected[id]
        else pl.selected[id] = true
        row.setAttribute('aria-checked', pl.selected[id] ? 'true' : 'false')
        updateSummary()
    })

    lpView.on('qq:importProgress', function (event) {
        renderImportProgress((event && event.payload) || {})
    })

    // 后端推送（登录成功 / 账号变化）
    lpView.on('qq:loginState', function (event) {
        var data = (event && event.payload) || {}
        if (data.phase === 'success') {
            setError('')
            // 先用 uin 占住「已登录」态，绝不退回扫码态；账号资料随后补
            renderAccount(null, data.uin)
            // 登录成功要顺手把歌单拉起来，否则歌单区一直停在「登录后可导入我的歌单」，
            // 必须切页面重挂载（重跑 bootstrap）才加载
            loadPlaylists(data.uin)
            lpView
                .request('qq:refreshAccount')
                .then(function (account) {
                    if (account) renderAccount(account)
                })
                .catch(function () {})
            return
        }
        if (data.phase === 'error') {
            setPanel('guest')
            setError(data.error || data.message || '登录失败')
            return
        }
        renderLogin(data)
    })

    // 后端在登录成功后会推一次账号结果：{ account, uin, accountError }
    lpView.on('qq:accountUpdated', function (event) {
        var data = (event && event.payload) || {}
        if (renderAccount(data.account, data.uin)) {
            setError('')
            // 与 loginState(success) 是同一轮登录的两条推送，靠 loadPlaylists 内部去重合并
            loadPlaylists((data.account && data.account.uin) || data.uin)
        }
        if (data.accountError) setError(data.accountError)
    })

    lpView.on('@theme', detectTheme)

    lpView.ready().then(function () {
        detectTheme()
        bootstrap()
    })
})()
