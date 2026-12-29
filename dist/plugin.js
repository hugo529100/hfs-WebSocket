'use strict'

// In-process WebSocket relay. It uses the ws module already bundled with HFS,
// so no child process, Python installation, or platform-specific executable is needed.
exports.repo = 'hugo529100/hfs-WebSocket'
exports.version = 2.2
exports.apiRequired = 12
exports.description = 'In-process WebSocket relay (Windows/Linux, no external executable)'

exports.config = {
  port: {
    type: 'number',
    defaultValue: 8123,
    label: 'Port number',
    helperText: 'TCP port for WebSocket clients. Kept at 8123 for MusicBroadcast/WalkieTalkie compatibility.'
  },
  debugMode: {
    type: 'boolean',
    defaultValue: false,
    label: 'Debug mode'
  }
}

// Same inactivity window as the old ws_server_pure.py.
const CONTROLLER_TIMEOUT_MS = 5000
const WS_OPEN = 1

exports.init = api => {
  const { WebSocketServer } = api.require('ws')
  const debugMode = api.getConfig('debugMode') === true
  const configuredPort = Number(api.getConfig('port'))
  const port = Number.isInteger(configuredPort) && configuredPort > 0 && configuredPort <= 65535
    ? configuredPort
    : 8123
  const host = '0.0.0.0'

  /** @type {Set<import('ws').WebSocket>} */
  const clients = new Set()
  /** Connection address fallback used when a JSON message has no senderId. */
  const clientIds = new WeakMap()
  const lastActivity = new Map()
  let controllerId = null
  let wss = null
  let stopped = false

  const debug = (...args) => {
    if (debugMode) api.log('[WebSocket]', ...args)
  }

  function fallbackId(ws) {
    let id = clientIds.get(ws)
    if (!id) {
      const socket = ws._socket
      id = `${socket?.remoteAddress || 'unknown'}:${socket?.remotePort || '?'}`
      clientIds.set(ws, id)
    }
    return id
  }

  function dropClient(ws, reason) {
    if (!clients.delete(ws)) return
    try { ws.terminate() } catch {}
    debug(`client disconnected (${reason}); ${clients.size} remaining`)
  }

  function broadcast(sender, text) {
    for (const client of [...clients]) {
      if (client === sender) continue
      if (client.readyState !== WS_OPEN) {
        clients.delete(client)
        continue
      }
      try {
        client.send(text, { binary: false }, error => {
          if (error) dropClient(client, 'send failed')
        })
      } catch (error) {
        dropClient(client, 'send threw')
      }
    }
  }

  function onMessage(ws, raw, isBinary) {
    if (stopped || isBinary) return

    let text
    try {
      text = Buffer.isBuffer(raw)
        ? raw.toString('utf8')
        : Array.isArray(raw)
          ? Buffer.concat(raw).toString('utf8')
          : Buffer.from(raw).toString('utf8')
    } catch {
      return
    }

    let message
    try {
      message = JSON.parse(text)
    } catch {
      debug('ignored invalid JSON message')
      return
    }
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      debug('ignored non-object JSON message')
      return
    }

    const senderId = Object.prototype.hasOwnProperty.call(message, 'senderId')
      ? message.senderId
      : fallbackId(ws)
    if (senderId !== null && typeof senderId === 'object') {
      debug('ignored message with invalid senderId')
      return
    }

    const now = Date.now()
    lastActivity.set(senderId, now)

    // Expire lazily, just like the original relay.
    if (controllerId !== null && now - (lastActivity.get(controllerId) ?? 0) > CONTROLLER_TIMEOUT_MS) {
      debug(`controller ${String(controllerId)} expired`)
      controllerId = null
    }

    if (controllerId === null || controllerId === senderId) {
      if (controllerId !== senderId) debug(`controller is now ${String(senderId)}`)
      controllerId = senderId
      broadcast(ws, text)
    }
  }

  try {
    wss = new WebSocketServer({
      port,
      host,
      perMessageDeflate: false
    })

    wss.on('connection', ws => {
      if (stopped) {
        try { ws.terminate() } catch {}
        return
      }
      clients.add(ws)
      debug(`client connected (${clients.size} total)`)
      ws.on('message', (data, isBinary) => onMessage(ws, data, isBinary))
      ws.on('close', () => {
        if (clients.delete(ws)) debug(`client disconnected; ${clients.size} remaining`)
      })
      ws.on('error', () => {
        if (clients.delete(ws)) debug(`client error; ${clients.size} remaining`)
      })
    })
    wss.on('listening', () => debug(`in-process relay listening on ws://${host}:${port}`))
    wss.on('error', error => {
      debug(`Server error on ${host}:${port}: ${error?.message || error}`)
    })
    debug(`starting in-process relay on ws://${host}:${port}`)
  } catch (error) {
    wss = null
    debug(`Failed to start in-process relay on ${host}:${port}: ${error?.message || error}`)
  }

  return {
    async unload() {
      stopped = true
      const sockets = [...clients]
      clients.clear()
      for (const ws of sockets) {
        try { ws.terminate() } catch {}
      }
      lastActivity.clear()
      const closing = wss
      wss = null
      if (closing) await new Promise(resolve => {
        try { closing.close(() => resolve()) } catch { resolve() }
      })
    }
  }
}
