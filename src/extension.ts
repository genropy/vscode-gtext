import * as vscode from 'vscode';
import * as path from 'path';
import { spawn, ChildProcess } from 'child_process';
import { GtextDiagnostics } from './diagnostics';

let serverProcess: ChildProcess | null = null;
let currentPort: number = 8080;
let previewPanel: vscode.WebviewPanel | null = null;
let diagnostics: GtextDiagnostics;

export function activate(context: vscode.ExtensionContext) {
    console.log('gtext preview extension activated');

    // Initialize diagnostics
    diagnostics = new GtextDiagnostics();
    context.subscriptions.push(diagnostics);

    // Analyze open documents
    vscode.workspace.textDocuments.forEach(doc => {
        if (doc.fileName.endsWith('.gtext')) {
            diagnostics.analyze(doc);
        }
    });

    // Analyze on document open
    context.subscriptions.push(
        vscode.workspace.onDidOpenTextDocument(doc => {
            if (doc.fileName.endsWith('.gtext')) {
                diagnostics.analyze(doc);
            }
        })
    );

    // Analyze on document change
    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument(event => {
            if (event.document.fileName.endsWith('.gtext')) {
                diagnostics.analyze(event.document);
            }
        })
    );

    // Clear diagnostics on document close
    context.subscriptions.push(
        vscode.workspace.onDidCloseTextDocument(doc => {
            if (doc.fileName.endsWith('.gtext')) {
                diagnostics.clear(doc);
            }
        })
    );

    // Register commands
    context.subscriptions.push(
        vscode.commands.registerCommand('gtext.preview', () => {
            openPreview(false);
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('gtext.previewToSide', () => {
            openPreview(true);
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('gtext.stopServer', () => {
            stopServer();
        })
    );

    // Stop server when extension is deactivated
    context.subscriptions.push({
        dispose: () => {
            stopServer();
        }
    });
}

async function openPreview(openToSide: boolean) {
    const editor = vscode.window.activeTextEditor;

    if (!editor) {
        vscode.window.showErrorMessage('No active editor');
        return;
    }

    const document = editor.document;

    if (!document.fileName.endsWith('.gtext')) {
        vscode.window.showErrorMessage('Active file is not a .gtext file');
        return;
    }

    // Get configuration
    const config = vscode.workspace.getConfiguration('gtext.preview');
    const port = config.get<number>('port', 8080);
    currentPort = port;

    // Start server if not running
    if (!serverProcess) {
        const started = await startServer(document.fileName, port);
        if (!started) {
            return;
        }
    }

    // Create or show preview panel
    const column = openToSide
        ? vscode.ViewColumn.Beside
        : vscode.ViewColumn.Active;

    if (previewPanel) {
        previewPanel.reveal(column);
    } else {
        previewPanel = vscode.window.createWebviewPanel(
            'gtextPreview',
            `Preview: ${path.basename(document.fileName)}`,
            column,
            {
                enableScripts: true,
                retainContextWhenHidden: true
            }
        );

        previewPanel.webview.html = getWebviewContent(currentPort);

        previewPanel.onDidDispose(() => {
            previewPanel = null;
        });
    }

    // Update title when document changes
    const changeListener = vscode.workspace.onDidChangeTextDocument(e => {
        if (e.document === document && previewPanel) {
            previewPanel.title = `Preview: ${path.basename(document.fileName)}`;
        }
    });

    previewPanel.onDidDispose(() => {
        changeListener.dispose();
    });
}

async function startServer(filePath: string, port: number): Promise<boolean> {
    return new Promise((resolve) => {
        vscode.window.showInformationMessage(`Starting gtext preview server on port ${port}...`);

        // Try to spawn gtext serve
        serverProcess = spawn('gtext', ['serve', filePath, '--port', port.toString()], {
            cwd: path.dirname(filePath)
        });

        let hasError = false;

        serverProcess.stderr?.on('data', (data) => {
            const message = data.toString();
            console.error('gtext server error:', message);

            if (message.includes('command not found') || message.includes('not recognized')) {
                hasError = true;
                vscode.window.showErrorMessage(
                    'gtext command not found. Make sure gtext is installed: pip install gtext[serve]'
                );
                serverProcess = null;
                resolve(false);
            } else if (message.includes('Address already in use')) {
                hasError = true;
                vscode.window.showErrorMessage(
                    `Port ${port} is already in use. Change the port in settings or stop the other server.`
                );
                serverProcess = null;
                resolve(false);
            }
        });

        serverProcess.stdout?.on('data', (data) => {
            const message = data.toString();
            console.log('gtext server:', message);

            if (message.includes('Preview Server')) {
                vscode.window.showInformationMessage('gtext preview server started');
                resolve(true);
            }
        });

        serverProcess.on('close', (code) => {
            console.log(`gtext server exited with code ${code}`);
            if (!hasError && code !== 0) {
                vscode.window.showWarningMessage(`gtext server stopped with code ${code}`);
            }
            serverProcess = null;
        });

        // Fallback: assume success after 2 seconds if no error
        setTimeout(() => {
            if (!hasError && serverProcess) {
                resolve(true);
            }
        }, 2000);
    });
}

function stopServer() {
    if (serverProcess) {
        serverProcess.kill();
        serverProcess = null;
        vscode.window.showInformationMessage('gtext preview server stopped');
    }

    if (previewPanel) {
        previewPanel.dispose();
        previewPanel = null;
    }
}

function getWebviewContent(port: number): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>gtext Preview</title>
    <style>
        body, html {
            margin: 0;
            padding: 0;
            width: 100%;
            height: 100%;
            overflow: hidden;
        }
        iframe {
            width: 100%;
            height: 100%;
            border: none;
        }
        .loading {
            display: flex;
            align-items: center;
            justify-content: center;
            height: 100vh;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            color: #666;
        }
    </style>
</head>
<body>
    <div class="loading" id="loading">Loading preview...</div>
    <iframe id="preview" style="display: none;" src="http://localhost:${port}"></iframe>
    <script>
        const iframe = document.getElementById('preview');
        const loading = document.getElementById('loading');

        iframe.onload = function() {
            loading.style.display = 'none';
            iframe.style.display = 'block';
        };

        // Show iframe after a short delay even if onload doesn't fire
        setTimeout(() => {
            loading.style.display = 'none';
            iframe.style.display = 'block';
        }, 1000);
    </script>
</body>
</html>`;
}

export function deactivate() {
    stopServer();
}
