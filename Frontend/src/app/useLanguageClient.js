import { useEffect, useRef, useState, useCallback } from "react";
import { createLanguageClient } from "monaco-languageclient";
import * as monaco from "monaco-editor";
import { toSocket } from "vscode-ws-jsonrpc";
import { WebSocketMessageReader, WebSocketMessageWriter } from "vscode-ws-jsonrpc";
import { CloseAction, ErrorAction, Transport } from "vscode-languageclient";

let languageClientInstance = null;
let initializationPromise = null;

export function useLanguageClient(editorRef, activeLanguage) {
  const [diagnostics, setDiagnostics] = useState([]);
  const clientRef = useRef(null);
  const isInitializedRef = useRef(false);

  const initializeClient = useCallback(async () => {
    if (initializationPromise) {
      return initializationPromise;
    }

    initializationPromise = (async () => {
      try {
        const workerUrl = `ws://${window.location.host}/lsp`;
        
        const webSocket = new WebSocket(workerUrl);
        
        await new Promise((resolve, reject) => {
          webSocket.onopen = resolve;
          webSocket.onerror = reject;
          setTimeout(() => reject(new Error("WebSocket connection timeout")), 5000);
        });

        const reader = new WebSocketMessageReader(webSocket);
        const writer = new WebSocketMessageWriter(webSocket);

        const languageClient = createLanguageClient({
          name: "TypeScript Language Client",
          clientOptions: {
            documentSelector: [
              { scheme: "inmemory", language: "typescript" },
              { scheme: "inmemory", language: "javascript" },
              { scheme: "inmemory", language: "typescriptreact" },
              { scheme: "inmemory", language: "javascriptreact" },
            ],
            synchronize: {
              configurationSection: "typescript",
            },
            initializationOptions: {
              hostInfo: "browser",
            },
            errorHandler: {
              error: () => ({ action: ErrorAction.Continue }),
              closed: () => ({ action: CloseAction.DoNotRestart }),
            },
          },
          connectionProvider: {
            get: (errorHandler, closeHandler) => {
              return Promise.resolve({
                reader,
                writer,
                onClose: () => webSocket.close(),
              });
            },
          },
        });

        clientRef.current = languageClient;
        languageClientInstance = languageClient;

        await languageClient.start();
        isInitializedRef.current = true;

        languageClient.onDidChangeDiagnostics((event) => {
          const uri = event.uri;
          const markerData = event.diagnostics.map((d) => ({
            severity: d.severity,
            message: d.message,
            startLineNumber: d.range.start.line + 1,
            startColumn: d.range.start.character + 1,
            endLineNumber: d.range.end.line + 1,
            endColumn: d.range.end.character + 1,
            source: "typescript",
          }));
          
          monaco.editor.setModelMarkers(
            monaco.editor.getModel(monaco.Uri.parse(uri)),
            "typescript",
            markerData
          );
        });

        return languageClient;
      } catch (error) {
        console.warn("LSP initialization failed, falling back to basic mode:", error);
        initializationPromise = null;
        throw error;
      }
    })();

    return initializationPromise;
  }, []);

  useEffect(() => {
    if (!editorRef.current || !activeLanguage) return;

    const model = editorRef.current.getModel();
    if (!model) return;

    const supportedLanguages = ["typescript", "javascript", "typescriptreact", "javascriptreact"];
    if (!supportedLanguages.includes(activeLanguage)) return;

    let mounted = true;

    initializeClient()
      .then((client) => {
        if (!mounted) {
          client.stop();
          return;
        }
      })
      .catch(() => {});

    return () => {
      mounted = false;
    };
  }, [editorRef, activeLanguage, initializeClient]);

  const dispose = useCallback(() => {
    if (clientRef.current && isInitializedRef.current) {
      clientRef.current.stop();
      isInitializedRef.current = false;
      clientRef.current = null;
      languageClientInstance = null;
      initializationPromise = null;
    }
  }, []);

  return { diagnostics, dispose, isReady: isInitializedRef.current };
}

export function getLanguageClient() {
  return languageClientInstance;
}