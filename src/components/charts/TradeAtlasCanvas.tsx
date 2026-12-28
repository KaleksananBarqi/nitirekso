import { useCallback, useEffect, useRef, useState } from 'react'
import type { Qt90mQuarter } from '../../lib/analytics/quarterly-theory'
import type { AtlasGraph, AtlasNode } from '../../lib/analytics/trade-atlas'
import { useI18n, type TranslationKey } from '../../lib/i18n'

export interface TradeAtlasCanvasProps {
    graph: AtlasGraph
    projectionMode: '3d' | '2d'
    selectedTradeId: number | null
    focusedLobeId: string | null
    focusedCycle90m: Qt90mQuarter | null
    activeTagFilter: string | null
    resetSignal: number
    onSelectTrade: (tradeId: number | null) => void
}

interface ThemePalette {
    bg: string
    fg: string
    muted: string
    border: string
    accent: string
    profit: string
    loss: string
    flat: string
}

interface ProjectedNode {
    node: AtlasNode
    sx: number
    sy: number
    depth: number
    scale: number
    screenRadius: number
}

function readThemePalette(): ThemePalette {
    if (typeof window === 'undefined') {
        return {
            bg: 'Canvas',
            fg: 'CanvasText',
            muted: 'GrayText',
            border: 'GrayText',
            accent: 'Highlight',
            profit: 'CanvasText',
            loss: 'CanvasText',
            flat: 'GrayText'
        }
    }
    const style = getComputedStyle(document.documentElement)
    const get = (varName: string, fallback: string) =>
        style.getPropertyValue(varName).trim() || fallback

    return {
        bg: get('--card', 'Canvas'),
        fg: get('--foreground', 'CanvasText'),
        muted: get('--muted-foreground', 'GrayText'),
        border: get('--border', 'GrayText'),
        accent: get('--primary', 'Highlight'),
        profit: get('--profit', 'CanvasText'),
        loss: get('--loss', 'CanvasText'),
        flat: get('--flat', 'GrayText')
    }
}

function rotate3d(
    x: number,
    y: number,
    z: number,
    yaw: number,
    pitch: number
): { rx: number; ry: number; rz: number } {
    const cosY = Math.cos(yaw)
    const sinY = Math.sin(yaw)
    const x1 = x * cosY - z * sinY
    const z1 = x * sinY + z * cosY

    const cosP = Math.cos(pitch)
    const sinP = Math.sin(pitch)
    const y2 = y * cosP - z1 * sinP
    const z2 = y * sinP + z1 * cosP

    return { rx: x1, ry: y2, rz: z2 }
}

export function TradeAtlasCanvas({
    graph,
    projectionMode,
    selectedTradeId,
    focusedLobeId,
    focusedCycle90m,
    activeTagFilter,
    resetSignal,
    onSelectTrade
}: TradeAtlasCanvasProps) {
    const { t } = useI18n()
    const canvasRef = useRef<HTMLCanvasElement | null>(null)
    const containerRef = useRef<HTMLDivElement | null>(null)

    const [palette, setPalette] = useState<ThemePalette>(() => readThemePalette())
    const [hoveredTradeId, setHoveredTradeId] = useState<number | null>(null)

    const cameraRef = useRef({
        yaw: 0.45,
        pitch: 0.25,
        zoom: 1.0,
        panX: 0,
        panY: 0
    })

    const projectedRef = useRef<ProjectedNode[]>([])
    const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
    const dragStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(null)
    const pinchDistRef = useRef<number | null>(null)

    // Pantau perubahan tema / preset di documentElement
    useEffect(() => {
        const update = () => setPalette(readThemePalette())
        update()
        const observer = new MutationObserver(update)
        observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['class', 'style', 'data-theme']
        })
        return () => observer.disconnect()
    }, [])

    // Reset kamera saat diminta
    useEffect(() => {
        cameraRef.current = {
            yaw: 0.45,
            pitch: 0.25,
            zoom: 1.0,
            panX: 0,
            panY: 0
        }
        draw()
    }, [resetSignal, projectionMode])

    const draw = useCallback(() => {
        const canvas = canvasRef.current
        const container = containerRef.current
        if (!canvas || !container) return

        const rect = container.getBoundingClientRect()
        const width = Math.max(240, Math.floor(rect.width))
        const height = Math.max(300, Math.floor(rect.height))
        const dpr = Math.min(2, window.devicePixelRatio || 1)

        if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
            canvas.width = Math.floor(width * dpr)
            canvas.height = Math.floor(height * dpr)
        }

        const ctx = canvas.getContext('2d')
        if (!ctx) return

        ctx.save()
        ctx.scale(dpr, dpr)

        // Background
        ctx.fillStyle = palette.bg
        ctx.fillRect(0, 0, width, height)

        const cam = cameraRef.current
        const cx = width / 2 + cam.panX
        const cy = height / 2 + cam.panY
        const baseScale = Math.min(width, height) * 0.34 * cam.zoom
        const fov = 3.2

        const projectPoint = (x: number, y: number, z: number) => {
            if (projectionMode === '2d') {
                return {
                    sx: cx + x * baseScale,
                    sy: cy + y * baseScale,
                    depth: 0,
                    scale: 1
                }
            }
            const { rx, ry, rz } = rotate3d(x, y, z, cam.yaw, cam.pitch)
            const perspective = fov / Math.max(0.8, fov + rz)
            return {
                sx: cx + rx * baseScale * perspective,
                sy: cy + ry * baseScale * perspective,
                depth: rz,
                scale: perspective
            }
        }

        const activeFocusId = hoveredTradeId ?? selectedTradeId
        const activeNeighborIds = new Set<number>()
        if (activeFocusId !== null) {
            activeNeighborIds.add(activeFocusId)
            const adj = graph.adjacencyByTradeId.get(activeFocusId) ?? []
            for (const edge of adj) {
                activeNeighborIds.add(edge.sourceTradeId)
                activeNeighborIds.add(edge.targetTradeId)
            }
        }

        const matchesFilter = (node: AtlasNode): boolean => {
            if (focusedLobeId && node.lobeId !== focusedLobeId) return false
            if (focusedCycle90m && node.qt.cycle90m !== focusedCycle90m) return false
            if (activeTagFilter && !node.tagNames.includes(activeTagFilter)) return false
            return true
        }

        // Proyeksikan seluruh node
        const projectedNodes: ProjectedNode[] = graph.nodes.map((node) => {
            const p =
                projectionMode === '2d'
                    ? projectPoint(node.position2d.x, node.position2d.y, 0)
                    : projectPoint(node.position3d.x, node.position3d.y, node.position3d.z)
            return {
                node,
                sx: p.sx,
                sy: p.sy,
                depth: p.depth,
                scale: p.scale,
                screenRadius: Math.max(3, node.radius * (projectionMode === '3d' ? p.scale : 1))
            }
        })

        // Depth sort: terjauh (depth besar) ke terdekat (depth kecil)
        projectedNodes.sort((a, b) => b.depth - a.depth)
        projectedRef.current = projectedNodes

        const projById = new Map<number, ProjectedNode>()
        for (const p of projectedNodes) {
            projById.set(p.node.tradeId, p)
        }

        // Layer 1: Lobe labels & anchor halos
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif'

        for (const lobe of graph.lobes) {
            const p =
                projectionMode === '2d'
                    ? projectPoint(lobe.flatCenter.x, lobe.flatCenter.y, 0)
                    : projectPoint(lobe.center.x, lobe.center.y, lobe.center.z)

            const lobeHasMatch =
                (!focusedLobeId || focusedLobeId === lobe.id) &&
                (!activeTagFilter ||
                    graph.nodes.some(
                        (n) => n.lobeId === lobe.id && n.tagNames.includes(activeTagFilter)
                    ))

            ctx.save()
            ctx.globalAlpha = lobeHasMatch ? 0.78 : 0.2
            const labelText = lobe.labelKey
                ? t(lobe.labelKey as TranslationKey).split(' (')[0]
                : lobe.labelFallback
            ctx.fillStyle = palette.muted
            ctx.fillText(`${labelText} · ${lobe.tradeCount}`, p.sx, p.sy - 14)
            ctx.restore()
        }

        // Layer 2: Edges
        const edgesToRender =
            activeFocusId !== null
                ? graph.edges
                : graph.edges.filter((e) => e.isPrimaryVisible)

        for (const edge of edgesToRender) {
            const a = projById.get(edge.sourceTradeId)
            const b = projById.get(edge.targetTradeId)
            if (!a || !b) continue

            const isConnectedToFocus =
                activeFocusId !== null &&
                (edge.sourceTradeId === activeFocusId || edge.targetTradeId === activeFocusId)

            if (activeFocusId !== null && !isConnectedToFocus && !edge.isPrimaryVisible) {
                continue
            }

            const bothMatch = matchesFilter(a.node) && matchesFilter(b.node)

            ctx.save()
            ctx.beginPath()
            ctx.moveTo(a.sx, a.sy)
            ctx.lineTo(b.sx, b.sy)

            if (isConnectedToFocus) {
                const isRevengeStreak = edge.mode === 'streakChain' && edge.weight >= 3
                ctx.strokeStyle = isRevengeStreak ? palette.loss : palette.accent
                ctx.lineWidth = 1.4
                ctx.globalAlpha = 0.85
            } else if (activeFocusId !== null) {
                ctx.strokeStyle = palette.border
                ctx.lineWidth = 0.8
                ctx.globalAlpha = 0.06
            } else {
                ctx.strokeStyle = palette.border
                ctx.lineWidth = 0.9
                ctx.globalAlpha = bothMatch ? 0.24 : 0.05
            }

            ctx.stroke()
            ctx.restore()
        }

        // Layer 3: Nodes
        for (const p of projectedNodes) {
            const { node, sx, sy, scale, screenRadius } = p
            const isSelected = node.tradeId === selectedTradeId
            const isHovered = node.tradeId === hoveredTradeId
            const isNeighbor = activeNeighborIds.has(node.tradeId)
            const isMatched = matchesFilter(node)

            const fillColor =
                node.outcome === 'profit'
                    ? palette.profit
                    : node.outcome === 'loss'
                      ? palette.loss
                      : palette.flat

            let alpha = projectionMode === '3d' ? Math.max(0.45, Math.min(1, 0.55 + (scale - 0.7) * 0.9)) : 0.92
            if (!isMatched) alpha = 0.14
            else if (activeFocusId !== null && !isNeighbor) alpha = 0.22

            ctx.save()
            ctx.globalAlpha = alpha
            ctx.beginPath()
            ctx.arc(sx, sy, screenRadius, 0, Math.PI * 2)
            ctx.fillStyle = fillColor
            ctx.fill()

            if (isSelected || isHovered) {
                ctx.globalAlpha = 0.95
                ctx.beginPath()
                ctx.arc(sx, sy, screenRadius + 3, 0, Math.PI * 2)
                ctx.strokeStyle = isSelected ? palette.accent : palette.fg
                ctx.lineWidth = 1.5
                ctx.stroke()
            }
            ctx.restore()
        }

        // Axis gizmo minimalis di pojok kanan bawah saat mode 3D
        if (projectionMode === '3d') {
            const gx = width - 34
            const gy = height - 34
            const axisLen = 16
            const axes: { label: string; vec: [number, number, number] }[] = [
                { label: 'X', vec: [1, 0, 0] },
                { label: 'Y', vec: [0, -1, 0] },
                { label: 'Z', vec: [0, 0, 1] }
            ]
            ctx.save()
            ctx.font = '600 9px ui-monospace, monospace'
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            for (const axis of axes) {
                const r = rotate3d(axis.vec[0], axis.vec[1], axis.vec[2], cam.yaw, cam.pitch)
                const ex = gx + r.rx * axisLen
                const ey = gy + r.ry * axisLen
                ctx.beginPath()
                ctx.moveTo(gx, gy)
                ctx.lineTo(ex, ey)
                ctx.strokeStyle = palette.muted
                ctx.globalAlpha = 0.5
                ctx.lineWidth = 1
                ctx.stroke()
                ctx.fillStyle = palette.muted
                ctx.globalAlpha = 0.8
                ctx.fillText(axis.label, gx + r.rx * (axisLen + 7), gy + r.ry * (axisLen + 7))
            }
            ctx.restore()
        }

        ctx.restore()
    }, [graph, palette, projectionMode, selectedTradeId, hoveredTradeId, focusedLobeId, focusedCycle90m, activeTagFilter, t])

    // Fokuskan kamera otomatis ke node yang dipilih (mis. saat klik tetangga di Inspector)
    useEffect(() => {
        if (selectedTradeId === null) return
        const targetNode = graph.nodes.find((n) => n.tradeId === selectedTradeId)
        if (!targetNode) return

        if (projectionMode === '3d') {
            const { x, y, z } = targetNode.position3d
            const targetYaw = -Math.atan2(x, z || 0.0001)
            const horiz = Math.hypot(x, z)
            const targetPitch = Math.max(
                -Math.PI / 2 + 0.15,
                Math.min(Math.PI / 2 - 0.15, Math.atan2(y, horiz || 0.0001))
            )
            cameraRef.current.yaw = targetYaw
            cameraRef.current.pitch = targetPitch
        } else {
            const container = containerRef.current
            if (container) {
                const rect = container.getBoundingClientRect()
                const baseScale = Math.min(rect.width, rect.height) * 0.34 * cameraRef.current.zoom
                cameraRef.current.panX = -targetNode.position2d.x * baseScale
                cameraRef.current.panY = -targetNode.position2d.y * baseScale
            }
        }
        draw()
    }, [selectedTradeId, graph.nodes, projectionMode, draw])

    useEffect(() => {
        draw()
    }, [draw])

    useEffect(() => {
        const container = containerRef.current
        if (!container || typeof ResizeObserver === 'undefined') return
        const ro = new ResizeObserver(() => draw())
        ro.observe(container)
        return () => ro.disconnect()
    }, [draw])

    const hitTest = (clientX: number, clientY: number, isTouch: boolean): AtlasNode | null => {
        const canvas = canvasRef.current
        if (!canvas) return null
        const rect = canvas.getBoundingClientRect()
        const x = clientX - rect.left
        const y = clientY - rect.top
        const pad = isTouch ? 14 : 8

        // Iterasi mundur (dari node terdekat kamera ke terjauh)
        const list = projectedRef.current
        for (let i = list.length - 1; i >= 0; i -= 1) {
            const p = list[i]
            if (!p) continue
            const dx = x - p.sx
            const dy = y - p.sy
            const r = p.screenRadius + pad
            if (dx * dx + dy * dy <= r * r) {
                return p.node
            }
        }
        return null
    }

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
        if (pointersRef.current.size === 1) {
            dragStartRef.current = { x: e.clientX, y: e.clientY, moved: false }
            pinchDistRef.current = null
        } else if (pointersRef.current.size === 2) {
            const pts = [...pointersRef.current.values()]
            if (pts[0] && pts[1]) {
                pinchDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
            }
        }
    }

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const prev = pointersRef.current.get(e.pointerId)
        if (!prev) {
            if (e.pointerType !== 'touch') {
                const hit = hitTest(e.clientX, e.clientY, false)
                const nextId = hit ? hit.tradeId : null
                if (nextId !== hoveredTradeId) setHoveredTradeId(nextId)
            }
            return
        }

        const dx = e.clientX - prev.x
        const dy = e.clientY - prev.y
        pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })

        if (pointersRef.current.size === 2) {
            const pts = [...pointersRef.current.values()]
            if (pts[0] && pts[1]) {
                const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
                if (pinchDistRef.current && pinchDistRef.current > 0) {
                    const ratio = dist / pinchDistRef.current
                    cameraRef.current.zoom = Math.max(0.6, Math.min(2.6, cameraRef.current.zoom * ratio))
                    draw()
                }
                pinchDistRef.current = dist
            }
            if (dragStartRef.current) dragStartRef.current.moved = true
            return
        }

        if (dragStartRef.current) {
            const totalMove = Math.hypot(
                e.clientX - dragStartRef.current.x,
                e.clientY - dragStartRef.current.y
            )
            if (totalMove >= 5) dragStartRef.current.moved = true
        }

        if (projectionMode === '3d') {
            cameraRef.current.yaw += dx * 0.008
            cameraRef.current.pitch = Math.max(
                -Math.PI / 2 + 0.1,
                Math.min(Math.PI / 2 - 0.1, cameraRef.current.pitch + dy * 0.008)
            )
        } else {
            cameraRef.current.panX += dx
            cameraRef.current.panY += dy
        }
        draw()
    }

    const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const wasClick = dragStartRef.current && !dragStartRef.current.moved && pointersRef.current.size === 1
        pointersRef.current.delete(e.pointerId)
        if (pointersRef.current.size < 2) pinchDistRef.current = null
        if (pointersRef.current.size === 0) dragStartRef.current = null

        if (wasClick) {
            const hit = hitTest(e.clientX, e.clientY, e.pointerType === 'touch')
            onSelectTrade(hit ? hit.tradeId : null)
        }
    }

    const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
        e.preventDefault()
        const factor = e.deltaY < 0 ? 1.1 : 0.91
        cameraRef.current.zoom = Math.max(0.6, Math.min(2.6, cameraRef.current.zoom * factor))
        draw()
    }

    return (
        <div
            ref={containerRef}
            className="relative w-full h-[380px] sm:h-[460px] lg:h-[520px] rounded-xl overflow-hidden bg-card ring-1 ring-border/60"
        >
            <canvas
                ref={canvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onWheel={handleWheel}
                style={{ touchAction: 'none' }}
                className="block w-full h-full cursor-grab active:cursor-grabbing"
            />

            <div className="pointer-events-none absolute top-2.5 right-3 text-[11px] text-muted-foreground/80 bg-card/80 backdrop-blur-xs px-2 py-0.5 rounded-md">
                <span className="hidden sm:inline">{t('atlas.hint.desktop')}</span>
                <span className="sm:hidden">{t('atlas.hint.mobile')}</span>
            </div>
        </div>
    )
}
