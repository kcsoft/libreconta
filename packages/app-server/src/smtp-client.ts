import net from "node:net";
import tls from "node:tls";

export interface SmtpSendConfig {
  host: string;
  port: number;
  secure?: boolean | number;
  username?: string;
  password?: string;
  from_email: string;
  from_name?: string;
}

export interface SmtpMessage {
  to_email: string;
  subject: string;
  body: string;
  html_body?: string;
}

function readSmtpResponse(sock: net.Socket): Promise<string> {
  return new Promise((resolve, reject) => {
    let buf = "";
    const onData = (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      const lines = buf.split(/\r?\n/).filter(Boolean);
      const last = lines[lines.length - 1];
      if (last && /^\d{3} /.test(last)) {
        cleanup();
        resolve(buf.trim());
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      resolve(buf.trim());
    };
    const cleanup = () => {
      sock.off("data", onData);
      sock.off("error", onError);
      sock.off("close", onClose);
    };
    sock.on("data", onData);
    sock.on("error", onError);
    sock.on("close", onClose);
  });
}

async function sendCmd(sock: net.Socket, cmd: string): Promise<string> {
  sock.write(`${cmd}\r\n`);
  const resp = await readSmtpResponse(sock);
  const code = Number(resp.slice(0, 3));
  if (code >= 400) {
    throw new Error(`SMTP ${cmd.split(" ")[0]} failed: ${resp}`);
  }
  return resp;
}

/**
 * Zero-dependency STARTTLS / implicit TLS SMTP email sender for the Bun app-server.
 */
export async function sendSmtpEmail(
  cfg: SmtpSendConfig,
  msg: SmtpMessage
): Promise<{ ok: boolean; response: string }> {
  const host = cfg.host.trim();
  const port = Number(cfg.port) || 587;
  const implicitTls = Boolean(cfg.secure) || port === 465;

  let sock: net.Socket = await new Promise((resolve, reject) => {
    const s = implicitTls
      ? tls.connect({ host, port, servername: host, rejectUnauthorized: false }, () => resolve(s))
      : net.connect({ host, port }, () => resolve(s));
    s.setTimeout(15000, () => {
      s.destroy(new Error(`SMTP connection timeout (${host}:${port})`));
    });
    s.once("error", reject);
  });

  try {
    await readSmtpResponse(sock);
    let ehlo = await sendCmd(sock, `EHLO libreconta.local`);

    if (!implicitTls && /STARTTLS/i.test(ehlo)) {
      await sendCmd(sock, "STARTTLS");
      sock = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const tlsSock = tls.connect(
          { socket: sock, servername: host, rejectUnauthorized: false },
          () => resolve(tlsSock)
        );
        tlsSock.once("error", reject);
      });
      ehlo = await sendCmd(sock, `EHLO libreconta.local`);
    }

    if (cfg.username?.trim()) {
      await sendCmd(sock, "AUTH LOGIN");
      await sendCmd(sock, Buffer.from(cfg.username.trim(), "utf8").toString("base64"));
      await sendCmd(sock, Buffer.from(cfg.password ?? "", "utf8").toString("base64"));
    }

    const fromEmail = (cfg.from_email || cfg.username || "noreply@libreconta.local").trim();
    const fromHeader = cfg.from_name?.trim() ? `"${cfg.from_name.trim()}" <${fromEmail}>` : `<${fromEmail}>`;

    await sendCmd(sock, `MAIL FROM:<${fromEmail}>`);
    await sendCmd(sock, `RCPT TO:<${msg.to_email.trim()}>`);
    await sendCmd(sock, "DATA");

    const isHtml = Boolean(msg.html_body?.trim());
    const content = isHtml ? msg.html_body! : msg.body;
    const safeContent = content.replace(/\r?\n\./g, "\r\n..");
    const mime = [
      `From: ${fromHeader}`,
      `To: <${msg.to_email.trim()}>`,
      `Subject: =?UTF-8?B?${Buffer.from(msg.subject, "utf8").toString("base64")}?=`,
      `Date: ${new Date().toUTCString()}`,
      `MIME-Version: 1.0`,
      `Content-Type: ${isHtml ? "text/html" : "text/plain"}; charset=UTF-8`,
      `Content-Transfer-Encoding: 8bit`,
      ``,
      safeContent,
      `.`,
    ].join("\r\n");

    const dataResp = await sendCmd(sock, mime);
    await sendCmd(sock, "QUIT").catch(() => undefined);
    sock.end();
    return { ok: true, response: dataResp };
  } catch (err) {
    sock.destroy();
    throw err;
  }
}
