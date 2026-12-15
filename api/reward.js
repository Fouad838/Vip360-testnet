const PiNetwork = require("pi-backend").default;

const clean = (v) => (v || "").replace(/[^\x20-\x7E]/g, "").trim();

async function makePayment(pi, uid) {
  return pi.createPayment({
    amount: 0.01,
    memo: "VIP360 reward",
    metadata: { product: "vip360_reward" },
    uid: uid
  });
}

module.exports = async function (req, res) {
  if (req.method !== "POST") return res.status(405).json({ e: "post_only" });

  const uid = req.body && req.body.uid;
  if (!uid) return res.status(400).json({ e: "no_uid" });

  const apiKey = clean(process.env.PI_API_KEY);
  const seed = clean(process.env.PI_WALLET_SEED);
  if (!apiKey) return res.status(500).json({ e: "missing_PI_API_KEY" });
  if (!seed) return res.status(500).json({ e: "missing_PI_WALLET_SEED" });

  const trace = [];
  const info = { seedLen: seed.length, seedHead: seed.slice(0, 1) };

  let pi;
  try {
    pi = new PiNetwork(apiKey, seed);
    trace.push("ctor_ok");
  } catch (e) {
    return res.status(500).json({ e: "ctor: " + e.message, trace: trace, info: info });
  }

  let paymentId;
  try {
    paymentId = await makePayment(pi, uid);
    trace.push("create_ok");
  } catch (e) {
    const d = e.response && e.response.data;
    const stuck = d && d.error === "ongoing_payment_found" && d.payment && d.payment.identifier;
    if (!stuck) {
      return res.status(500).json({
        e: "create: " + (e.message || e),
        trace: trace,
        info: info,
        status: e.response && e.response.status,
        data: d
      });
    }
    try {
      await pi.cancelPayment(stuck);
      trace.push("cancelled_stuck");
    } catch (e2) {
      trace.push("cancel_fail: " + (e2.message || e2));
    }
    try {
      paymentId = await makePayment(pi, uid);
      trace.push("create_ok_retry");
    } catch (e3) {
      return res.status(500).json({
        e: "create_retry: " + (e3.message || e3),
        trace: trace,
        info: info,
        status: e3.response && e3.response.status,
        data: e3.response && e3.response.data
      });
    }
  }

  let pay = null;
  try { pay = await pi.getPayment(paymentId); trace.push("get_ok"); }
  catch (e) { trace.push("get_fail: " + (e.message || e)); }

  let txid;
  try {
    txid = await pi.submitPayment(paymentId);
    trace.push("submit_ok");
  } catch (e) {
    return res.status(500).json({
      e: "submit: " + (e.message || e),
      trace: trace,
      info: info,
      paymentId: paymentId,
      from: pay && pay.from_address,
      to: pay && pay.to_address,
      network: pay && pay.network,
      status: e.response && e.response.status,
      data: e.response && e.response.data
    });
  }

  try {
    const done = await pi.completePayment(paymentId, txid);
    trace.push("complete_ok");
    return res.status(200).json({ ok: true, paymentId: paymentId, txid: txid, status: done && done.status });
  } catch (e) {
    return res.status(500).json({
      e: "complete: " + (e.message || e),
      trace: trace,
      txid: txid,
      status: e.response && e.response.status,
      data: e.response && e.response.data
    });
  }
};
