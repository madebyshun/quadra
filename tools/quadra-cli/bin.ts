import { main } from "./main";

main(process.argv.slice(2)).then(
  (code) => {
    // the MCP server keeps running on stdin; everything else ends with its code (WalletConnect keeps sockets open)
    if (code >= 0) process.exit(code);
  },
  (e) => {
    process.stderr.write(`quadra: ${(e as Error).message}\n`);
    process.exit(1);
  },
);
