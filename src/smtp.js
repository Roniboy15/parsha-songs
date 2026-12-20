export function smtpOptions(env=process.env) {
  const host=env.SMTP_HOST?.trim(),user=env.SMTP_USER?.trim();
  if (!host || !user || !env.SMTP_PASS) return null;
  // Brevo keys do not contain spaces. Preserve passwords for other providers.
  const pass=host.toLowerCase()==="smtp-relay.brevo.com"?env.SMTP_PASS.trim():env.SMTP_PASS;
  const port=Number(env.SMTP_PORT || 587);
  const secure=port===465 || ["true","1"].includes(env.SMTP_SECURE?.trim().toLowerCase());
  return {host,port,secure,auth:{user,pass},
    connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000};
}

// Never return the SMTP transcript, address, or other account details.
export function smtpFailure(err) {
  if ([525,535].includes(err.responseCode)) return "smtp-"+err.responseCode;
  const code=["EAUTH","EENVELOPE","ECONNECTION","ETIMEDOUT","ESOCKET","EDNS"].includes(err.code)?err.code:"failed";
  return "smtp-"+code;
}
