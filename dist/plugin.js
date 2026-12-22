exports.repo = "hugo529100/hfs-WebSocket"
exports.version = 1.2
exports.apiRequired = 12
exports.description = "Standalone WebSocket server manager"

exports.config = {
  port: {
    type: 'number',
    defaultValue: 8123,
    label: 'Port number'
  },
  debugMode: {
    type: 'boolean',
    defaultValue: false,
    label: 'Debug mode'
  },
  autoRestartInterval: {
    type: 'number',
    defaultValue: 1800,
    label: 'Auto-restart interval (seconds)',
    helperText: 'Set to 0 to disable auto-restart'
  }
}

let wsProcess = null
let restartTimer = null

exports.init = api => {
  const { spawn, spawnSync } = api.require('child_process')
  const os = api.require('os')
  const path = api.require('path')
  const fs = api.require('fs')

  // 直接使用插件的 public 文件夹中的 ws_server.exe（完整路径）
  const getWsExePath = () => {
    const pluginDir = __dirname
    const publicPath = path.join(pluginDir, 'public', 'ws_server.exe')
    if (fs.existsSync(publicPath)) {
      return publicPath
    }
    // 备用：检查插件根目录
    const rootPath = path.join(pluginDir, 'ws_server.exe')
    if (fs.existsSync(rootPath)) {
      return rootPath
    }
    return null
  }

  const startServer = () => {
    const exePath = getWsExePath()
    const port = String(api.getConfig('port') || 8123)
    const host = '0.0.0.0'
    const debugMode = api.getConfig('debugMode') || false
    const restartInterval = (api.getConfig('autoRestartInterval') || 1800) * 1000

    if (!exePath) {
      api.log('错误: 未找到 ws_server.exe，请确认已放置在插件的 public 文件夹内')
      return
    }

    const exeName = path.basename(exePath).replace(/\.exe$/i, '')

    const killExistingProcesses = () => {
      try {
        if (os.platform() === 'win32') {
          spawnSync('taskkill', ['/IM', `${exeName}.exe`, '/F', '/T', '/FI', 'STATUS eq RUNNING'], {
            windowsHide: true,
            stdio: 'ignore'
          })
          if (debugMode) {
            api.log(`已终止Windows进程: ${exeName}.exe`)
          }
          spawnSync('timeout', ['/T', '1'], { windowsHide: true })
        } else {
          spawnSync('pkill', ['-f', exeName], {
            stdio: 'ignore'
          })
          if (debugMode) {
            api.log(`已终止Unix进程: ${exeName}`)
          }
        }
      } catch (e) {
        if (debugMode) {
          api.log('没有需要终止的进程:', e.message)
        }
      }
    }

    killExistingProcesses()

    try {
      const args = ['--port', port, '--host', host]

      if (debugMode) {
        api.log('启动WebSocket服务器:', exePath, args.join(' '))
      }

      const options = {
        detached: true,
        windowsHide: true,
        stdio: debugMode ? 'inherit' : 'ignore'
      }

      if (os.platform() === 'win32') {
        options.creationflags = 0x08000000
      }

      wsProcess = spawn(exePath, args, options)

      if (restartInterval > 0) {
        if (restartTimer) clearTimeout(restartTimer)
        restartTimer = setTimeout(() => {
          if (debugMode) api.log('定期重启WebSocket服务器...')
          killExistingProcesses()
          startServer()
        }, restartInterval)
      }

      if (debugMode) {
        api.log(`WebSocket服务器已启动: ws://${host}:${port}`)
        api.log(`进程PID: ${wsProcess.pid}`)
      }

      wsProcess.on('exit', (code) => {
        if (debugMode) {
          api.log(`WebSocket服务器已退出，代码: ${code}`)
        }
        wsProcess = null
      })

      wsProcess.on('error', (err) => {
        api.log('WebSocket服务器启动错误:', err.message)
        wsProcess = null
      })

    } catch (err) {
      api.log('WebSocket启动失败:', err.message || err)
    }
  }

  startServer()

  return {
    unload() {
      if (restartTimer) clearTimeout(restartTimer)

      if (wsProcess) {
        const debugMode = api.getConfig('debugMode') || false
        if (debugMode) {
          api.log('正在停止WebSocket服务器...')
        }
        try {
          const exePath = getWsExePath()
          const exeName = exePath
            ? path.basename(exePath).replace(/\.exe$/i, '')
            : 'ws_server'

          if (os.platform() === 'win32') {
            spawnSync('taskkill', ['/IM', `${exeName}.exe`, '/F', '/T'], {
              windowsHide: true,
              stdio: 'ignore'
            })
          } else {
            spawnSync('pkill', ['-f', exeName], {
              stdio: 'ignore'
            })
          }
        } catch (e) {
          if (debugMode) {
            api.log('停止服务器时出错:', e.message)
          }
        }
        wsProcess = null
      }
    }
  }
}