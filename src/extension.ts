import * as vscode from 'vscode';
import * as path from 'path';
import { spawn, ChildProcess, exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import { GtextDiagnostics } from './diagnostics';

const execAsync = promisify(exec);

let serverProcess: ChildProcess | null = null;
let currentPort: number = 8080;
let diagnostics: GtextDiagnostics;

export function activate(context: vscode.ExtensionContext) {
    console.log('gtext extension activated');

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
        vscode.commands.registerCommand('gtext.render', () => {
            renderFile();
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('gtext.startServer', () => {
            startServerCommand();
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

async function renderFile() {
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

    // Save the file first if it has unsaved changes
    if (document.isDirty) {
        await document.save();
    }

    const sourceFile = document.fileName;
    const outputFile = sourceFile.replace(/\.gtext$/, '');
    const workingDir = path.dirname(sourceFile);

    try {
        vscode.window.showInformationMessage('Rendering gtext file...');

        // Execute gtext render
        const { stdout, stderr } = await execAsync(
            `gtext render "${path.basename(sourceFile)}"`,
            { cwd: workingDir }
        );

        if (stderr && !stderr.includes('Rendered')) {
            console.error('gtext render stderr:', stderr);
        }

        // Check if output file was created
        if (fs.existsSync(outputFile)) {
            // Open the rendered file in editor
            const doc = await vscode.workspace.openTextDocument(outputFile);
            await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);

            vscode.window.showInformationMessage(`Rendered: ${path.basename(outputFile)}`);
        } else {
            vscode.window.showErrorMessage('Output file was not created');
        }
    } catch (error: any) {
        const errorMessage = error.message || String(error);

        if (errorMessage.includes('command not found') || errorMessage.includes('not recognized')) {
            vscode.window.showErrorMessage(
                'gtext command not found. Make sure gtext is installed: pip install gtext'
            );
        } else {
            vscode.window.showErrorMessage(`Failed to render: ${errorMessage}`);
        }
        console.error('gtext render error:', error);
    }
}

async function startServerCommand() {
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
    const config = vscode.workspace.getConfiguration('gtext.server');
    const port = config.get<number>('port', 8090);
    currentPort = port;

    if (serverProcess) {
        vscode.window.showWarningMessage('Server is already running. Stop it first.');
        return;
    }

    const started = await startServer(document.fileName, port);
    if (started) {
        vscode.window.showInformationMessage(
            `Server started on http://localhost:${port}`
        );
    }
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
        vscode.window.showInformationMessage('gtext server stopped');
    } else {
        vscode.window.showInformationMessage('No server is running');
    }
}

export function deactivate() {
    stopServer();
}
