# Realm macOS 客户端

应用优先打开配置的站点，连接失败时加载内置副本。桌面端可使用系统 OCR。

在仓库根目录执行以下命令。构建环境需要 Node.js、Python 3 和 macOS 命令行工具。

```sh
npm ci
npm --prefix desktop ci
REALM_SITE_URL=https://realm.example.org bash desktop/build-app.sh
```

生成的应用位于 `desktop/out/`。
