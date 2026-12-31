/* SPDX-License-Identifier: MIT */
(function (root) {
    'use strict'
    var icon = root.NcmIcon

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
        })
    }

    /** 本地封面路径需经 asset.localhost 暴露；iframe 源无法直接加载 file://。 */
    function toAssetUrl(value) {
        if (!value) return ''
        var v = String(value).trim()
        if (/^(https?:|data:|blob:)/i.test(v)) return v
        if (/^file:\/\//i.test(v)) {
            try { v = decodeURIComponent(v.slice(7)) } catch (e) { v = v.slice(7) }
            if (/^\/[a-zA-Z]:/.test(v)) v = v.slice(1)
            else if (/^\/localhost\//i.test(v)) v = v.slice(11)
        }
        if (/^[a-zA-Z]:[\\/]/.test(v) || v.charAt(0) === '/' || v.charAt(0) === '\\') {
            return 'http://asset.localhost/' + v.replace(/\\/g, '/').replace(/^\/+/, '')
                .split('/').map(encodeURIComponent).join('/')
        }
        return v
    }

    function imgTag(url, cls) {
        var src = toAssetUrl(url)
        if (!src) return ''
        return '<img' + (cls ? ' class="' + cls + '"' : '') + ' src="' + esc(src) +
            '" loading="lazy" decoding="async" alt="" onerror="this.remove()">'
    }

    /** 无封面 / 加载失败占位：双圆环唱片。 */
    function discPlaceholder() {
        return '<svg class="bi disc-rings" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"' +
            ' aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>'
    }

    /** 封面容器：底层双圆环占位，图片绝对覆盖其上，加载失败自动移除图片露出圆环。 */
    function cover(url, cls) {
        return '<span class="cover' + (cls ? ' ' + cls : '') + '">' + discPlaceholder() + imgTag(url) + '</span>'
    }

    function iconBtn(opts) {
        var o = opts || {}
        return '<button type="button" class="ui-icon-btn' +
            (o.danger ? ' danger' : '') + (o.className ? ' ' + o.className : '') + '"' +
            (o.action ? ' data-' + o.action + '="' + esc(o.value) + '"' : '') +
            ' aria-label="' + esc(o.label || '操作') + '" title="' + esc(o.title || o.label || '操作') + '"' +
            (o.disabled ? ' disabled' : '') + '>' +
            icon(o.icon || 'x', { size: o.size || 14 }) + '</button>'
    }

    /** 专业 Checkbox：原生 input 覆盖视觉方框，键盘可达，支持 checked / indeterminate。 */
    function checkboxHtml(opts) {
        var o = opts || {}
        return '<span class="ui-check">' +
            '<input type="checkbox" class="ui-check-input"' +
            (o.checked ? ' checked' : '') + (o.disabled ? ' disabled' : '') +
            (o.ariaLabel ? ' aria-label="' + esc(o.ariaLabel) + '"' : '') + '>' +
            '<span class="ui-check-box" aria-hidden="true">' +
            icon('check', { size: 12, className: 'chk-on' }) +
            icon('dash', { size: 12, className: 'chk-mix' }) +
            '</span></span>'
    }

    /** 带图片的选择器：editable 支持输入搜索 + 始终可新建，readonly 仅选存量歌单。 */
    function SelectPicker(opts) {
        var self = this
        this.o = opts
        this.root = opts.root
        this.input = opts.input
        this.toggle = opts.toggle
        this.menu = opts.menu
        this.thumb = opts.thumb
        this.mode = opts.mode || 'readonly'
        this.direction = opts.direction || 'down'
        this.options = opts.options || []
        this.selectedId = opts.selectedId || ''
        this.onSelect = opts.onSelect || function () {}
        this.onQuery = opts.onQuery || function () {}
        this.createLabel = opts.createLabel || function (q) { return '新建：' + q }
        this.active = -1
        this.items = []

        root.document.body.appendChild(this.menu)
        this.menu.addEventListener('click', function (e) { e.stopPropagation() })
        this.input.addEventListener('focus', function () { if (self.mode === 'editable') self.open() })
        this.input.addEventListener('input', function () {
            if (self.mode !== 'editable') return
            self.selectedId = ''
            self.setThumb('')
            self.onQuery(self.query())
            self.open()
        })
        this.input.addEventListener('keydown', function (e) { self.onKeydown(e) })
        this.toggle.addEventListener('click', function (e) {
            e.stopPropagation()
            if (self.isOpen()) self.close()
            else self.open()
        })
        this.menu.addEventListener('mousedown', function (e) { e.preventDefault() })
        this.menu.addEventListener('click', function (e) {
            var opt = e.target.closest('[data-pick-id], [data-pick-new]')
            if (!opt) return
            var id = opt.getAttribute('data-pick-id')
            if (id) {
                var p = self.find(id)
                if (!p) return
                self.selectExisting(p)
            } else {
                var name = self.query()
                self.selectedId = ''
                self.setThumb('')
                self.onSelect({ id: '', name: name, isNew: true })
                self.close()
            }
        })
    }

    SelectPicker.prototype.query = function () { return this.input.value.trim() }
    SelectPicker.prototype.find = function (id) {
        return this.options.find(function (p) { return p.id === id })
    }
    SelectPicker.prototype.setOptions = function (list) {
        this.options = list || []
        if (this.isOpen()) this.renderMenu()
    }
    SelectPicker.prototype.setThumb = function (url) {
        if (!this.thumb) return
        var has = Boolean(toAssetUrl(url))
        this.thumb.innerHTML = icon('music-note', { size: 12 }) + imgTag(url)
        this.thumb.hidden = !has
        this.root.classList.toggle('has-thumb', has)
    }
    SelectPicker.prototype.selectExisting = function (p) {
        this.selectedId = p.id
        this.input.value = p.name || ''
        this.setThumb(p.pic)
        this.onSelect({ id: p.id, name: p.name, isNew: false })
        this.close()
    }
    SelectPicker.prototype.setValue = function (text) {
        this.selectedId = ''
        this.input.value = text || ''
        this.setThumb('')
    }
    SelectPicker.prototype.clear = function () {
        this.selectedId = ''
        this.input.value = ''
        this.setThumb('')
    }
    SelectPicker.prototype.isOpen = function () { return !this.menu.hidden }
    SelectPicker.prototype.close = function () {
        this.menu.hidden = true
        this.input.setAttribute('aria-expanded', 'false')
        this.toggle.classList.remove('is-open')
        this.active = -1
    }
    SelectPicker.prototype.onKeydown = function (e) {
        if (e.key === 'Escape') { this.close(); this.input.blur(); return }
        if (!this.isOpen()) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { this.open(); e.preventDefault() }
            return
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!this.items.length) return
            var delta = e.key === 'ArrowDown' ? 1 : -1
            this.active = (this.active + delta + this.items.length) % this.items.length
            this.highlight()
            e.preventDefault()
        } else if (e.key === 'Enter') {
            var target = this.active >= 0 ? this.items[this.active] : this.items[0]
            if (target) target.click()
            else this.close()
            e.preventDefault()
        }
    }
    SelectPicker.prototype.highlight = function () {
        var self = this
        this.items.forEach(function (el, i) { el.classList.toggle('hover', i === self.active) })
        var cur = this.items[this.active]
        if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' })
    }
    SelectPicker.prototype.renderMenu = function () {
        var self = this
        var q = this.mode === 'editable' ? this.query() : ''
        var html = ''
        if (this.mode === 'editable' && q) {
            html += '<div class="picker-option" data-pick-new="1" role="option">' +
                icon('plus', { size: 14 }) +
                '<span class="opt-name opt-new">' + esc(this.createLabel(q)) + '</span></div>'
        }
        html += this.options.length
            ? this.options.map(function (p) {
                return '<div class="picker-option' + (self.selectedId === p.id ? ' sel' : '') +
                    '" data-pick-id="' + esc(p.id) + '" role="option">' +
                    cover(p.pic) + '<span class="opt-name" title="' + esc(p.name) + '">' + esc(p.name) + '</span></div>'
            }).join('')
            : '<div class="picker-empty">暂无已有歌单</div>'
        this.menu.innerHTML = html
        this.items = Array.prototype.slice.call(this.menu.querySelectorAll('.picker-option'))
        this.active = -1
        this.position()
    }
    SelectPicker.prototype.position = function () {
        var r = this.root.getBoundingClientRect()
        this.menu.style.maxHeight = ''
        this.menu.hidden = false
        var natural = Math.min(this.menu.scrollHeight || 140, 320)
        var below = root.innerHeight - r.bottom - 8
        var above = r.top - 8
        var dir = this.direction
        if (dir === 'up' && above < Math.min(natural, 160) && below > above) dir = 'down'
        else if (dir === 'down' && below < Math.min(natural, 160) && above > below) dir = 'up'
        var avail = dir === 'up' ? above : below
        var maxH = Math.max(84, Math.min(320, avail))
        this.menu.style.maxHeight = Math.round(maxH) + 'px'
        var h = Math.min(natural, maxH)
        var top = dir === 'up' ? r.top - h - 4 : r.bottom + 4
        top = Math.max(8, Math.min(top, root.innerHeight - h - 8))
        var width = r.width
        var left = Math.max(8, Math.min(r.left, root.innerWidth - width - 8))
        this.menu.style.top = Math.round(top) + 'px'
        this.menu.style.left = Math.round(left) + 'px'
        this.menu.style.width = Math.round(width) + 'px'
        this.input.setAttribute('aria-expanded', 'true')
        this.toggle.classList.add('is-open')
    }
    SelectPicker.prototype.open = function () {
        if (this.isOpen()) { this.renderMenu(); return }
        this.renderMenu()
    }

    function parseColor(value) {
        var s = String(value || '').trim()
        var hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
        if (hex) {
            var h = hex[1]
            if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
            return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
        }
        var rgb = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
        if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
        return null
    }

    function luminance(c) {
        var f = c.map(function (x) {
            var v = x / 255
            return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
        })
        return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]
    }

    function contrast(a, b) {
        var l1 = luminance(a), l2 = luminance(b)
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    }

    function mix(a, b, weight) {
        return [0, 1, 2].map(function (i) { return Math.round(a[i] * (1 - weight) + b[i] * weight) })
    }

    function cssColor(c) { return 'rgb(' + c.join(', ') + ')' }

    /** 所有表面色由纸面与文字色同源派生，避免宿主主题缺变量时深浅混用导致看不清。 */
    function applyTheme() {
        var doc = root.document
        if (!doc || !root.getComputedStyle) return
        var el = doc.documentElement
        var cs = root.getComputedStyle(el)
        var ink = parseColor(cs.getPropertyValue('--color-text-primary')) || [32, 30, 27]
        var inkLum = luminance(ink)
        var isDark = inkLum > 0.45

        var paper = null
        var sources = ['--color-page', '--color-surface', '--color-fill', '--color-chrome']
        for (var i = 0; i < sources.length; i++) {
            var c = parseColor(cs.getPropertyValue(sources[i]))
            if (c && contrast(ink, c) >= 4.5 &&
                (isDark ? luminance(c) < inkLum : luminance(c) > inkLum)) { paper = c; break }
        }
        if (!paper) paper = isDark ? [24, 24, 28] : [255, 255, 255]

        var steps = isDark
            ? { surface: 0.09, fill: 0.17, raised: 0.25 }
            : { surface: 0.025, fill: 0.065, raised: 0.11 }

        function set(name, value) { el.style.setProperty(name, value) }
        set('--bg', cssColor(paper))
        set('--surface', cssColor(mix(paper, ink, steps.surface)))
        set('--fill', cssColor(mix(paper, ink, steps.fill)))
        set('--raised', cssColor(mix(paper, ink, steps.raised)))
        set('--text', cssColor(ink))
        set('--text-2', cssColor(mix(paper, ink, 0.78)))
        set('--text-3', cssColor(mix(paper, ink, 0.62)))
        set('--hover', 'color-mix(in srgb, var(--text) 9%, transparent)')
        set('--hover-strong', 'color-mix(in srgb, var(--text) 15%, transparent)')
        set('--border', 'color-mix(in srgb, var(--text) 13%, transparent)')
        set('--border-strong', 'color-mix(in srgb, var(--text) 22%, transparent)')
        set('--divider', 'color-mix(in srgb, var(--text) 10%, transparent)')
        set('--row-hover', 'color-mix(in srgb, var(--text) 6%, transparent)')
        set('--row-sel', 'color-mix(in srgb, var(--text) 10%, transparent)')
        set('--row-sel-hover', 'color-mix(in srgb, var(--text) 14%, transparent)')
        set('--scroll-thumb', 'color-mix(in srgb, var(--text) 22%, transparent)')
        set('--scroll-thumb-hover', 'color-mix(in srgb, var(--text) 36%, transparent)')

        var accent = parseColor(cs.getPropertyValue('--color-accent')) ||
            parseColor(cs.getPropertyValue('--color-primary')) || [23, 132, 68]
        if (contrast(accent, paper) < 4.5) accent = mix(accent, ink, isDark ? 0.45 : 0.35)
        var primary = parseColor(cs.getPropertyValue('--color-primary')) || accent
        set('--accent', cssColor(accent))
        set('--tint', 'color-mix(in srgb, var(--accent) 12%, var(--bg))')
        set('--tint-strong', 'color-mix(in srgb, var(--accent) 20%, var(--bg))')
        set('--solid', cssColor(primary))
        var fgChoices = [[255, 255, 255], ink, paper]
        var fg = fgChoices[0]
        fgChoices.forEach(function (c) {
            if (contrast(primary, c) > contrast(primary, fg)) fg = c
        })
        set('--on-brand', cssColor(fg))
        set('--solid-hover', cssColor(mix(primary, isDark ? [255, 255, 255] : [0, 0, 0], 0.12)))
        ;[['--danger', '--color-danger', [226, 75, 74]],
          ['--success', '--color-success', [22, 163, 74]]].forEach(function (pair) {
            var c = parseColor(cs.getPropertyValue(pair[1])) || pair[2]
            if (contrast(c, paper) < 4.5) c = mix(c, ink, isDark ? 0.35 : 0.3)
            set(pair[0], cssColor(c))
        })
    }

    root.NcmUI = {
        esc: esc,
        toAssetUrl: toAssetUrl,
        imgTag: imgTag,
        cover: cover,
        discPlaceholder: discPlaceholder,
        iconBtn: iconBtn,
        checkboxHtml: checkboxHtml,
        SelectPicker: SelectPicker,
        applyTheme: applyTheme,
    }
})(window)
