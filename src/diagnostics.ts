import * as vscode from 'vscode';
import { spawn } from 'child_process';

export class GtextDiagnostics {
    private diagnosticCollection: vscode.DiagnosticCollection;

    constructor() {
        this.diagnosticCollection = vscode.languages.createDiagnosticCollection('gtext');
    }

    public async analyze(document: vscode.TextDocument): Promise<void> {
        if (!document.fileName.endsWith('.gtext')) {
            return;
        }

        const diagnostics: vscode.Diagnostic[] = [];

        // Check for common issues
        const text = document.getText();
        const lines = text.split('\n');

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];

            // Check for unclosed include blocks
            if (line.trim() === '```include') {
                // Find closing ```
                let closed = false;
                for (let j = i + 1; j < lines.length; j++) {
                    if (lines[j].trim() === '```') {
                        closed = true;
                        break;
                    }
                }

                if (!closed) {
                    const range = new vscode.Range(i, 0, i, line.length);
                    const diagnostic = new vscode.Diagnostic(
                        range,
                        'Include block is not closed',
                        vscode.DiagnosticSeverity.Error
                    );
                    diagnostics.push(diagnostic);
                }
            }

            // Check for invalid include syntax
            if (line.includes('```include') && line.trim() !== '```include') {
                const range = new vscode.Range(i, 0, i, line.length);
                const diagnostic = new vscode.Diagnostic(
                    range,
                    'Include block should be on its own line',
                    vscode.DiagnosticSeverity.Warning
                );
                diagnostics.push(diagnostic);
            }

            // Check for file paths that might not exist
            const includePattern = /^([^:]+)$/;
            const match = line.match(includePattern);
            if (match && i > 0 && lines[i - 1].trim() === '```include') {
                const path = match[1].trim();
                if (path && !path.startsWith('cli:') && !path.startsWith('glob:') && !path.startsWith('#')) {
                    // This looks like a file path - we could check if it exists
                    // For now, just a warning if it contains suspicious characters
                    if (path.includes('\\')) {
                        const range = new vscode.Range(i, 0, i, line.length);
                        const diagnostic = new vscode.Diagnostic(
                            range,
                            'Use forward slashes (/) in file paths, not backslashes',
                            vscode.DiagnosticSeverity.Warning
                        );
                        diagnostics.push(diagnostic);
                    }
                }
            }
        }

        this.diagnosticCollection.set(document.uri, diagnostics);
    }

    public clear(document: vscode.TextDocument): void {
        this.diagnosticCollection.delete(document.uri);
    }

    public dispose(): void {
        this.diagnosticCollection.dispose();
    }
}
