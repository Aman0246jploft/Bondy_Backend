const express = require("express");
const router = express.Router();
const {
  Transaction,
  User,
  Payout,
  GlobalSetting,
  WalletHistory,
} = require("../../db");
const HTTP_STATUS = require("../../utils/statusCode");
const { apiErrorRes, apiSuccessRes, getUserLanguage } = require("../../utils/globalFunction");
const constantsMessage = require("../../utils/constantsMessage");
const checkRole = require("../../middlewares/checkRole");
const { roleId, translateWalletType, translateWalletDescription } = require("../../utils/Role");
const { notifyPayoutResult } = require("../services/serviceNotification");

// --- Organizer APIs ---

// 1. Get Earnings Summary (Organizer)
const getOrganizerEarnings = async (req, res) => {
  try {
    const userId = req.user.userId;
    const userLang = await getUserLanguage(req, userId);
    const { filterType, startDate, endDate } = req.query;

    const user = await User.findById(userId).select(
      "totalEarnings payoutBalance bankDetails roleId verifications bankAccounts",
    );

    if (!user) {
      return apiErrorRes(HTTP_STATUS.NOT_FOUND, res, constantsMessage.USER_NOT_FOUND);
    }

    // Construct date filter query
    let dateFilter = {};
    const now = new Date();

    if (filterType === 'this_month') {
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      dateFilter.createdAt = { $gte: startOfMonth };
    } else if (filterType === 'this_year') {
      const startOfYear = new Date(now.getFullYear(), 0, 1);
      dateFilter.createdAt = { $gte: startOfYear };
    } else if (filterType === 'last_7_days') {
      const last7Days = new Date(now);
      last7Days.setDate(last7Days.getDate() - 7);
      dateFilter.createdAt = { $gte: last7Days };
    } else if (filterType === 'last_30_days') {
      const last30Days = new Date(now);
      last30Days.setDate(last30Days.getDate() - 30);
      dateFilter.createdAt = { $gte: last30Days };
    } else if (startDate && endDate) {
      dateFilter.createdAt = {
        $gte: new Date(startDate),
        $lte: new Date(new Date(endDate).setHours(23, 59, 59, 999))
      };
    } else if (startDate) {
      dateFilter.createdAt = { $gte: new Date(startDate) };
    } else if (endDate) {
      dateFilter.createdAt = { $lte: new Date(new Date(endDate).setHours(23, 59, 59, 999)) };
    }

    const payoutQuery = { organizerId: userId, ...dateFilter };
    const walletHistoryQuery = { userId, ...dateFilter };
    const transactionQuery = { userId, status: "PAID", ...dateFilter };

    const payoutHistory = await Payout.find(payoutQuery).sort({
      createdAt: -1,
    });

    const walletHistory = await WalletHistory.find(walletHistoryQuery)
      .populate("payoutId", "status amount paidAt paymentReference adminNote")
      .populate("transactionId", "status paymentStatus userId")
      .sort({ createdAt: -1 })
      .limit(50); // Limit to last 50 transactions

    // Fetch user's own ticket/course purchases (Transaction model)
    const userTransactions = await Transaction.find(transactionQuery)
      .populate("eventId", "eventTitle")
      .populate("courseId", "courseTitle")
      .sort({ createdAt: -1 })
      .limit(50);

    // Map Transactions to matched WalletHistory structure for a unified view
    const mappedTransactions = userTransactions.map((t) => ({
      _id: t._id,
      amount: -t.totalAmount, // Negative to show expenditure
      type: t.bookingType === "PROMOTION" ? "PROMOTION" : "PURCHASE",
      description:
        t.bookingType === "EVENT"
          ? `Event: ${t.eventId?.eventTitle || "Unknown Event"}`
          : t.bookingType === "PROMOTION"
          ? `Promotion Package`
          : `Course: ${t.courseId?.courseTitle || "Unknown Course"}`,
      createdAt: t.createdAt,
      bookingId: t.bookingId,
      status: t.status,
    }));

    // Combine WalletHistory (earnings/payouts/referrals) and Transactions (purchases)
    const combinedHistory = [...walletHistory, ...mappedTransactions]
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 50);

    const minPayoutSetting = await GlobalSetting.findOne({
      key: "MIN_PAYOUT_CONFIG",
    });
    const minPayout = Math.max(10000, minPayoutSetting ? Number(minPayoutSetting.value) || 10000 : 10000);

    // Build quick lookup for linked payouts
    const payoutMap = new Map();
    payoutHistory.forEach((p) => {
      if (p?._id) payoutMap.set(p._id.toString(), p);
    });

    // Format types and round amounts to 2 decimal places in walletHistory
    const formattedWalletHistory = combinedHistory.map((item) => {
      const doc = item.toObject ? item.toObject() : { ...item };

      if (typeof doc.amount === "number") {
        doc.amount = Number(doc.amount.toFixed(2));
      }
      if (typeof doc.balanceAfter === "number") {
        doc.balanceAfter = Number(doc.balanceAfter.toFixed(2));
      }

      // Resolve real status and payout details
      const pIdStr = doc.payoutId?._id
        ? doc.payoutId._id.toString()
        : doc.payoutId
        ? doc.payoutId.toString()
        : null;
      const linkedPayout =
        (pIdStr && payoutMap.get(pIdStr)) ||
        (doc.payoutId && typeof doc.payoutId === "object" ? doc.payoutId : null);

      if (linkedPayout) {
        doc.status = linkedPayout.status;
        doc.payoutStatus = linkedPayout.status;
        doc.paidAt = linkedPayout.paidAt || null;
        doc.paymentReference = linkedPayout.paymentReference || null;
        doc.adminNote = linkedPayout.adminNote || null;
      } else if (!doc.status) {
        doc.status = "PAID";
      }

      if (doc.type) {
        doc.type = translateWalletType(doc.type, userLang);
      }
      if (doc.description) {
        doc.description = translateWalletDescription(doc.description, userLang);
      }

      return doc;
    });

    const approvedBankAccounts = (user.bankAccounts || []).filter(b => b.status === "approved" || b.isVerified === true);

    // --- Analytics: Compute summary for the filtered period ---
    // Earnings = sum of TICKET_SALE + COURSE_SALE in the filtered walletHistory
    const earningTypes = ["TICKET_SALE", "COURSE_SALE"];
    const deductionTypes = ["REFUND", "CANCELLATION_DEDUCTION"];

    // Use the full (unsliced) walletHistory for accurate period stats
    const allWalletInPeriod = await WalletHistory.find(walletHistoryQuery).lean();

    const periodEarnings = allWalletInPeriod
      .filter(w => earningTypes.includes(w.type))
      .reduce((sum, w) => sum + (w.amount || 0), 0);

    const periodDeductions = allWalletInPeriod
      .filter(w => deductionTypes.includes(w.type))
      .reduce((sum, w) => sum + Math.abs(w.amount || 0), 0);

    const periodNetEarnings = periodEarnings - periodDeductions;

    // Pending = total amount in PENDING payout requests (no date filter, reflects current state)
    const pendingPayouts = await Payout.find({ organizerId: userId, status: "PENDING" });
    const pendingAmount = pendingPayouts.reduce((sum, p) => sum + (p.amount || 0), 0);

    // Available balance = payoutBalance (current withdrawable balance)
    const availableBalance = user.payoutBalance ? Number(user.payoutBalance.toFixed(2)) : 0;

    // Total balance = available + pending
    const totalBalance = Number((availableBalance + pendingAmount).toFixed(2));

    return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.EARNINGS_FETCHED, {
      // --- Existing keys (unchanged) ---
      totalEarnings: user.totalEarnings ? Number(user.totalEarnings.toFixed(2)) : 0,
      payoutBalance: user.payoutBalance ? Number(user.payoutBalance.toFixed(2)) : 0,
      bankAccounts: approvedBankAccounts,
      payoutHistory,
      walletHistory: formattedWalletHistory,
      minPayout,
      // --- New summary keys ---
      availableBalance,
      pending: Number(pendingAmount.toFixed(2)),
      totalBalance,
      analytics: {
        earnings: Number(periodEarnings.toFixed(2)),         // from bookings in period
        deductions: Number(periodDeductions.toFixed(2)),     // refunds & cancellations in period
        netEarnings: Number(periodNetEarnings.toFixed(2)),   // earnings - deductions
      },
    });
  } catch (error) {
    console.error("Error in getOrganizerEarnings:", error);
    return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, error.message);
  }
};

// 2. Update Bank Details (Organizer) - Legacy
const updateBankDetails = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { accountName, accountNumber, bankName, ifscCode, swiftCode } =
      req.body;

    const user = await User.findByIdAndUpdate(
      userId,
      {
        $set: {
          bankDetails: {
            accountName,
            accountNumber,
            bankName,
            ifscCode,
            swiftCode,
          },
        },
      },
      { new: true },
    );

    return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.BANK_DETAILS_UPDATED, {
      bankDetails: user.bankDetails,
    });
  } catch (error) {
    console.error("Error in updateBankDetails:", error);
    return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, error.message);
  }
};

// 2.1 Add Bank Account (Organizer)
const addBankAccount = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { bankName, bankHolderName, accountNumber, otherDetails } = req.body;

    if (!bankName || !bankHolderName || !accountNumber) {
      return apiErrorRes(HTTP_STATUS.BAD_REQUEST, res, constantsMessage.BANK_NAME_HOLDER_NAME_AND_ACCOUNT_NUMBER);
    }

    const user = await User.findById(userId);
    if (!user) return apiErrorRes(HTTP_STATUS.NOT_FOUND, res, constantsMessage.USER_NOT_FOUND);

    const hasPendingBank = user.bankAccounts && user.bankAccounts.some(b => b.status === "pending");
    if (hasPendingBank) {
      return apiErrorRes(HTTP_STATUS.BAD_REQUEST, res, constantsMessage.PENDING_BANK_ACCOUNT);
    }

    const isFirstBank = !user.bankAccounts || user.bankAccounts.length === 0;
    if (!user.bankAccounts) user.bankAccounts = [];

    user.bankAccounts.push({
      bankName,
      bankHolderName,
      accountNumber,
      otherDetails: otherDetails || null,
      isVerified: false,
      status: "pending",
      isPrimary: isFirstBank
    });

    await user.save();

    return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.BANK_ACCOUNT_ADDED_SUCCESSFULLY_WAITING, {
      bankAccounts: user.bankAccounts
    });
  } catch (error) {
    console.error("Error in addBankAccount:", error);
    return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, error.message);
  }
};

// 2.2 Set Primary Bank Account (Organizer)
const setPrimaryBankAccount = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { accountId } = req.params;

    const user = await User.findById(userId);
    if (!user) return apiErrorRes(HTTP_STATUS.NOT_FOUND, res, constantsMessage.USER_NOT_FOUND);

    const accountToSet = user.bankAccounts.find(acc => acc._id.toString() === accountId);
    if (!accountToSet) {
      return apiErrorRes(HTTP_STATUS.NOT_FOUND, res, constantsMessage.BANK_ACCOUNT_NOT_FOUND);
    }

    if (accountToSet.status !== "approved") {
      return apiErrorRes(HTTP_STATUS.BAD_REQUEST, res, constantsMessage.ONLY_APPROVED_BANK_ACCOUNTS_CAN_BE_SET_A);
    }

    user.bankAccounts.forEach(acc => {
      acc.isPrimary = (acc._id.toString() === accountId);
    });

    await user.save();

    return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.PRIMARY_BANK_ACCOUNT_UPDATED_SUCCESSFULL, {
      bankAccounts: user.bankAccounts
    });
  } catch (error) {
    console.error("Error in setPrimaryBankAccount:", error);
    return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, error.message);
  }
};

// 2.3 Remove Bank Account (Organizer)
const removeBankAccount = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { accountId } = req.params;

    const user = await User.findById(userId);
    if (!user) return apiErrorRes(HTTP_STATUS.NOT_FOUND, res, constantsMessage.USER_NOT_FOUND);

    const accountIndex = user.bankAccounts.findIndex(acc => acc._id.toString() === accountId);
    if (accountIndex === -1) {
      return apiErrorRes(HTTP_STATUS.NOT_FOUND, res, constantsMessage.BANK_ACCOUNT_NOT_FOUND);
    }

    const accountToRemove = user.bankAccounts[accountIndex];
    user.bankAccounts.splice(accountIndex, 1);

    // If the removed account was primary, set the first approved one as primary
    if (accountToRemove.isPrimary && user.bankAccounts.length > 0) {
      const approvedAccount = user.bankAccounts.find(acc => acc.status === "approved");
      if (approvedAccount) {
        approvedAccount.isPrimary = true;
      }
    }

    await user.save();

    return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.BANK_ACCOUNT_REMOVED_SUCCESSFULLY, {
      bankAccounts: user.bankAccounts
    });
  } catch (error) {
    console.error("Error in removeBankAccount:", error);
    return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, error.message);
  }
};

// 2.4 Get Bank Accounts (Organizer)
const getOrganizerBankAccounts = async (req, res) => {
  try {
    const userId = req.user.userId;
    const user = await User.findById(userId).select("bankAccounts");
    if (!user) {
      return apiErrorRes(HTTP_STATUS.NOT_FOUND, res, constantsMessage.USER_NOT_FOUND);
    }
    return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.BANK_ACCOUNTS_FETCHED_SUCCESSFULLY, {
      bankAccounts: user.bankAccounts || []
    });
  } catch (error) {
    console.error("Error in getOrganizerBankAccounts:", error);
    return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, error.message);
  }
};

// 2.5 Request Payout (Organizer)
const requestPayout = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { amount, paymentReference, accountId } = req.body; // accountId to select specific bank

    if (!amount || amount <= 0) {
      return apiErrorRes(HTTP_STATUS.BAD_REQUEST, res, constantsMessage.INVALID_AMOUNT);
    }

    const minPayoutSetting = await GlobalSetting.findOne({
      key: "MIN_PAYOUT_CONFIG",
    });
    const minPayout = Math.max(10000, minPayoutSetting ? Number(minPayoutSetting.value) || 10000 : 10000);

    if (amount < minPayout) {
      return apiErrorRes(
        HTTP_STATUS.BAD_REQUEST,
        res,
        `${constantsMessage.MINIMUM_PAYOUT_AMOUNT_IS_X}${minPayout.toLocaleString()}`,
      );
    }

    const user = await User.findById(userId);
    if (!user) {
      return apiErrorRes(HTTP_STATUS.NOT_FOUND, res, constantsMessage.USER_NOT_FOUND);
    }

    if (user.payoutBalance < amount) {
      return apiErrorRes(HTTP_STATUS.BAD_REQUEST, res, constantsMessage.INSUFFICIENT_BALANCE);
    }

    let selectedBank = null;
    if (accountId) {
      selectedBank = user.bankAccounts?.find(b => b._id.toString() === accountId);
      if (!selectedBank) {
        return apiErrorRes(HTTP_STATUS.BAD_REQUEST, res, constantsMessage.SELECTED_BANK_ACCOUNT_NOT_FOUND);
      }
      if (selectedBank.status !== "approved") {
        return apiErrorRes(HTTP_STATUS.BAD_REQUEST, res, constantsMessage.SELECTED_BANK_ACCOUNT_IS_NOT_APPROVED);
      }
    } else {
      // Fallback to primary or any approved bank
      selectedBank = user.bankAccounts?.find(b => b.isPrimary && b.status === "approved") ||
        user.bankAccounts?.find(b => b.status === "approved");
    }

    if (!selectedBank) {
      // Fallback to legacy bank verification check just in case
      if (user.verifications?.bankVerification?.status !== "approved") {
        return apiErrorRes(HTTP_STATUS.BAD_REQUEST, res, constantsMessage.NO_APPROVED_BANK_ACCOUNT_FOUND_FOR_PAYOU);
      }
    }

    let finalPaymentReference = paymentReference || "Requested by user";
    if (selectedBank) {
      finalPaymentReference = `${finalPaymentReference} (Bank: ${selectedBank.bankName}, Acc: ${selectedBank.accountNumber})`;
    } else if (user.verifications?.bankVerification?.bankName) {
      finalPaymentReference = `${finalPaymentReference} (Bank: ${user.verifications.bankVerification.bankName}, Acc: ${user.verifications.bankVerification.accountNumber})`;
    }

    // 1. Create Payout Request
    const newPayout = new Payout({
      organizerId: userId,
      amount: amount,
      status: "PENDING",
      paymentReference: finalPaymentReference,
    });
    await newPayout.save();

    // 2. Debit User Balance
    user.payoutBalance -= amount;
    await user.save();

    // 3. Record in Wallet History
    const historyEntry = new WalletHistory({
      userId: userId,
      amount: -amount, // Negative for debit
      type: "PAYOUT_REQUEST",
      payoutId: newPayout._id,
      balanceAfter: user.payoutBalance,
      description: `Payout Request of ${amount}`,
    });
    await historyEntry.save();

    return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.PAYOUT_REQUEST_SUBMITTED, {
      payout: newPayout,
      newBalance: user.payoutBalance,
    });
  } catch (error) {
    console.error("Error in requestPayout:", error);
    return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, error.message);
  }
};

// --- Admin APIs ---

// 3. Get Pending Payouts (Admin)
const getPendingPayouts = async (req, res) => {
  try {
    const ORGANIZERs = await User.find({
      roleId: roleId.ORGANIZER,
      payoutBalance: { $gt: 0 },
    })
      .select(
        "firstName lastName email contactNumber bankDetails payoutBalance",
      )
      .sort({ payoutBalance: -1 });

    return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.PENDING_PAYOUTS_FETCHED, {
      ORGANIZERs,
    });
  } catch (error) {
    console.error("Error in getPendingPayouts:", error);
    return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, error.message);
  }
};

// 4. Mark Payout as Paid (Admin)
const markPayoutAsPaid = async (req, res) => {
  try {
    const { ORGANIZERId, amount, paymentReference, adminNote } = req.body;

    const ORGANIZER = await User.findById(ORGANIZERId);
    if (!ORGANIZER) {
      return apiErrorRes(HTTP_STATUS.NOT_FOUND, res, constantsMessage.USER_NOT_FOUND);
    }

    if (ORGANIZER.payoutBalance < amount) {
      return apiErrorRes(
        HTTP_STATUS.BAD_REQUEST,
        res,
        constantsMessage.INSUFFICIENT_BALANCE,
      );
    }

    // Create Payout Record
    const payout = new Payout({
      organizerId: ORGANIZERId,
      amount,
      paymentReference,
      adminNote,
      status: "PAID",
      paidAt: new Date(),
    });
    await payout.save();
    ORGANIZER.payoutBalance -= amount;
    await ORGANIZER.save();

    // Wallet History
    const walletEntry = new WalletHistory({
      userId: ORGANIZERId,
      amount: -amount,
      type: "ADJUSTMENT", // or MANUAL_PAYOUT
      payoutId: payout._id,
      balanceAfter: ORGANIZER.payoutBalance,
      description: `Admin manual payout: ${adminNote || "No notes"}`,
    });
    await walletEntry.save();

    return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.PAYOUT_MARKED_PAID, {
      payout,
    });
  } catch (error) {
    console.error("Error in markPayoutAsPaid:", error);
    return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, error.message);
  }
};

// 5. Get Admin Stats (Admin)
const getAdminStats = async (req, res) => {
  try {
    const paidTransactions = await Transaction.find({ status: "PAID" });

    const stats = {
      totalVolume: 0,
      totalCommission: 0,
      totalEarningToOrganizers: 0,
      transactionCount: paidTransactions.length,
      eventTransactionCount: 0,
      courseTransactionCount: 0,
    };

    paidTransactions.forEach((tnx) => {
      stats.totalVolume += tnx.totalAmount;
      stats.totalCommission += tnx.commissionAmount || 0;
      stats.totalEarningToOrganizers += tnx.organizerEarning || 0;

      if (tnx.bookingType === "EVENT") stats.eventTransactionCount++;
      else stats.courseTransactionCount++;
    });

    // Payout stats
    const paidPayouts = await Payout.find({ status: "PAID" });
    const pendingPayoutBalance = await User.aggregate([
      { $match: { payoutBalance: { $gt: 0 } } },
      { $group: { _id: null, total: { $sum: "$payoutBalance" } } },
    ]);

    stats.totalPayoutsMade = paidPayouts.reduce((sum, p) => sum + p.amount, 0);
    stats.totalPayoutsPending =
      pendingPayoutBalance.length > 0 ? pendingPayoutBalance[0].total : 0;

    return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.ADMIN_STATS_FETCHED, { stats });
  } catch (error) {
    console.error("Error in getAdminStats:", error);
    return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, error.message);
  }
};

// Cleaned up duplicate lines
// Route to approve/reject payout requests would be better than just "mark-paid" (which creates new)
// But following existing pattern, we can add a route to approve existing.
router.post(
  "/approve-request",
  checkRole([roleId.SUPER_ADMIN]),
  async (req, res) => {
    try {
      const { payoutId, transactionId, adminNote } = req.body;
      // transactionId here is bank transaction ID, not DB ID

      const payout = await Payout.findById(payoutId);
      if (!payout)
        return apiErrorRes(
          HTTP_STATUS.NOT_FOUND,
          res,
          constantsMessage.PAYOUT_NOT_FOUND,
        );
      if (payout.status !== "PENDING")
        return apiErrorRes(
          HTTP_STATUS.BAD_REQUEST,
          res,
          constantsMessage.PAYOUT_NOT_PENDING,
        );

      payout.status = "PAID";
      payout.paymentReference = transactionId;
      payout.adminNote = adminNote;
      payout.paidAt = new Date();
      await payout.save();

      // No balance change needed as it was deducted on request.
      // Just log history? Optional, since 'PAYOUT_REQUEST' already logged the debit.
      // Maybe log a 'PAYOUT_COMPLETED' event?

      // Notify the organizer (non-blocking)
      notifyPayoutResult(
        String(payout.organizerId),
        "approved",
        payout.amount,
        String(payout._id),
        adminNote,
      ).catch((e) =>
        console.error("[Notification] notifyPayoutResult (approved):", e),
      );

      return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.PAYOUT_APPROVED);
    } catch (e) {
      return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, e.message);
    }
  },
);

router.post(
  "/reject-request",
  checkRole([roleId.SUPER_ADMIN]),
  async (req, res) => {
    try {
      const { payoutId, adminNote } = req.body;

      const payout = await Payout.findById(payoutId);
      if (!payout)
        return apiErrorRes(
          HTTP_STATUS.NOT_FOUND,
          res,
          constantsMessage.PAYOUT_NOT_FOUND,
        );
      if (payout.status !== "PENDING")
        return apiErrorRes(
          HTTP_STATUS.BAD_REQUEST,
          res,
          constantsMessage.PAYOUT_NOT_PENDING,
        );

      payout.status = "CANCELLED"; // or REJECTED
      payout.adminNote = adminNote;
      await payout.save();

      // CMS: Refund the amount back to user
      const user = await User.findById(payout.organizerId);
      user.payoutBalance += payout.amount;
      await user.save();

      // Log History
      const walletEntry = new WalletHistory({
        userId: user._id,
        amount: payout.amount,
        type: "PAYOUT_REJECTED",
        payoutId: payout._id,
        balanceAfter: user.payoutBalance,
        description: `Payout rejected: ${adminNote || "No reason provided"}`,
      });
      await walletEntry.save();

      // Notify the organizer (non-blocking)
      notifyPayoutResult(
        String(payout.organizerId),
        "rejected",
        payout.amount,
        String(payout._id),
        adminNote,
      ).catch((e) =>
        console.error("[Notification] notifyPayoutResult (rejected):", e),
      );

      return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.PAYOUT_REJECTED);
    } catch (e) {
      return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, e.message);
    }
  },
);

// ─── Admin: Finance Stats ────────────────────────────────────────────────────
const getFinanceStats = async (req, res) => {
  try {
    const [paidTxns, pendingPayouts, paidPayouts, refundTxns] =
      await Promise.all([
        Transaction.find({
          status: "PAID",
          bookingType: { $in: ["EVENT", "COURSE", "PROMOTION"] },
        }),
        Payout.find({ status: "PENDING" }).populate(
          "organizerId",
          "firstName lastName email",
        ),
        Payout.find({ status: "PAID" }),
        Transaction.find({ status: { $in: ["REFUNDED", "REFUND_INITIATED"] } }),
      ]);

    const totalRevenue = paidTxns.reduce((s, t) => s + (t.totalAmount || 0), 0);
    const totalCommission = paidTxns.reduce(
      (s, t) => s + (t.commissionAmount || 0),
      0,
    );
    const totalOrganizerEarnings = paidTxns.reduce(
      (s, t) => s + (t.organizerEarning || 0),
      0,
    );
    const totalPayoutsMade = paidPayouts.reduce(
      (s, p) => s + (p.amount || 0),
      0,
    );
    const pendingPayoutsAmount = pendingPayouts.reduce(
      (s, p) => s + (p.amount || 0),
      0,
    );
    const refundTotal = refundTxns.reduce(
      (s, t) => s + (t.refundAmount || t.totalAmount || 0),
      0,
    );

    // Recent 10 paid transactions
    const recentTransactions = await Transaction.find({
      status: "PAID",
      bookingType: { $in: ["EVENT", "COURSE", "PROMOTION"] },
    })
      .sort({ createdAt: -1 })
      .limit(10)
      .populate("userId", "firstName lastName email")
      .populate("eventId", "eventTitle")
      .populate("courseId", "courseTitle")
      .lean();

    return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.FINANCE_STATS_FETCHED, {
      totalRevenue,
      totalCommission,
      totalOrganizerEarnings,
      totalPayoutsMade,
      pendingPayoutsAmount,
      pendingPayoutCount: pendingPayouts.length,
      refundCount: refundTxns.length,
      refundTotal,
      transactionCount: paidTxns.length,
      recentTransactions,
    });
  } catch (error) {
    console.error("Error in getFinanceStats:", error);
    return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, error.message);
  }
};

// ─── Admin: All Payouts (paginated) ──────────────────────────────────────────
const getAllPayouts = async (req, res) => {
  try {
    const { status, page = 1, limit = 10, search } = req.query;
    const query = {};
    if (status && status !== "ALL") query.status = status;

    let payouts = await Payout.find(query)
      .populate(
        "organizerId",
        "firstName lastName email bankDetails payoutBalance",
      )
      .sort({ createdAt: -1 })
      .lean();

    if (search) {
      const rawQ = String(search).trim().toLowerCase();
      const cleanQ = rawQ.replace(/^#/, "").trim();

      payouts = payouts.filter((p) => {
        const idStr = String(p._id || "").toLowerCase();
        const shortId = idStr.slice(-6);
        const fName = String(p.organizerId?.firstName || "").toLowerCase();
        const lName = String(p.organizerId?.lastName || "").toLowerCase();
        const fullName = `${fName} ${lName}`.trim();
        const revFullName = `${lName} ${fName}`.trim();
        const email = String(p.organizerId?.email || "").toLowerCase();
        const payRef = String(p.paymentReference || "").toLowerCase();

        return (
          idStr.includes(rawQ) ||
          idStr.includes(cleanQ) ||
          shortId.includes(cleanQ) ||
          `#${shortId}`.includes(rawQ) ||
          fName.includes(rawQ) ||
          lName.includes(rawQ) ||
          fullName.includes(rawQ) ||
          revFullName.includes(rawQ) ||
          email.includes(rawQ) ||
          payRef.includes(rawQ) ||
          payRef.includes(cleanQ)
        );
      });
    }

    const total = payouts.length;
    const skip = (Number(page) - 1) * Number(limit);
    const paginatedPayouts = payouts.slice(skip, skip + Number(limit));

    return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.PAYOUTS_FETCHED, {
      payouts: paginatedPayouts,
      total,
      page: Number(page),
      limit: Number(limit),
      totalPages: Math.ceil(total / Number(limit)),
    });
  } catch (error) {
    console.error("Error in getAllPayouts:", error);
    return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, error.message);
  }
};

// ─── Admin: All Transactions (Unified Master Ledger) ──────────────────────────
const getAllTransactions = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      type = "ALL", // "ALL" | "PURCHASE" | "WALLET_DEPOSIT" | "WITHDRAWAL" | "REFUND"
      status = "ALL", // "ALL" | "PAID" | "PENDING" | "REFUNDED" | "CANCELLED"
      paymentMethod = "ALL", // "ALL" | "QPAY" | "WALLET" | "BANK_TRANSFER" etc.
      startDate,
      endDate,
      search,
    } = req.query;

    const needTxns = !type || type === "ALL" || type === "PURCHASE" || type === "REFUND";
    const needWallets = !type || type === "ALL" || type === "WALLET_DEPOSIT";
    const needPayouts = !type || type === "ALL" || type === "WITHDRAWAL";

    const [txns, wallets, payouts, tCounts, wCount, pCount] = await Promise.all([
      needTxns
        ? Transaction.find()
            .sort({ createdAt: -1 })
            .populate("userId", "firstName lastName email phone")
            .populate({
              path: "eventId",
              select: "eventTitle location venue createdBy",
              populate: { path: "createdBy", select: "firstName lastName email phone bankDetails" },
            })
            .populate({
              path: "courseId",
              select: "courseTitle location createdBy",
              populate: { path: "createdBy", select: "firstName lastName email phone bankDetails" },
            })
            .lean()
        : Promise.resolve([]),
      needWallets
        ? WalletHistory.find({
            type: { $in: ["TICKET_SALE", "COURSE_SALE", "ADJUSTMENT", "REFERRAL"] },
          })
            .sort({ createdAt: -1 })
            .populate("userId", "firstName lastName email phone bankDetails")
            .lean()
        : Promise.resolve([]),
      needPayouts
        ? Payout.find()
            .sort({ createdAt: -1 })
            .populate("organizerId", "firstName lastName email phone bankDetails bankAccounts")
            .lean()
        : Promise.resolve([]),
      Transaction.find().select("status refundAmount").lean(),
      WalletHistory.countDocuments({
        type: { $in: ["TICKET_SALE", "COURSE_SALE", "ADJUSTMENT", "REFERRAL"] },
      }),
      Payout.countDocuments(),
    ]);

    let globalPurchases = 0;
    let globalRefunds = 0;
    for (const t of tCounts) {
      if (t.status === "REFUNDED" || (t.refundAmount && t.refundAmount > 0)) {
        globalRefunds++;
      } else {
        globalPurchases++;
      }
    }

    // Permanent global counts for category tabs (so badges never collapse to 0 when another tab is clicked)
    const counts = {
      all: globalPurchases + globalRefunds + wCount + pCount,
      purchases: globalPurchases,
      walletDeposits: wCount,
      withdrawals: pCount,
      refunds: globalRefunds,
    };

    let allItems = [];

    // 1. Map Transactions (Purchases and Refunds)
    for (const t of txns) {
      const isRefund = t.status === "REFUNDED" || (t.refundAmount && t.refundAmount > 0);
      const displayId = `#${(t.bookingId ? t.bookingId.slice(-8) : String(t._id).slice(-8)).toUpperCase()}`;
      const orgUser = t.eventId?.createdBy || t.courseId?.createdBy || null;

      if (isRefund) {
        if (!type || type === "ALL" || type === "REFUND") {
          allItems.push({
            _id: t._id,
            bookingId: t.bookingId || `BK-${String(t._id).slice(-6).toUpperCase()}`,
            displayId,
            type: "REFUND",
            typeLabel: "Customer Refund",
            flow: "REFUND",
            bookingType: t.bookingType || "EVENT",
            itemTitle: t.eventId?.eventTitle || t.courseId?.courseTitle || "Booking",
            description: t.refundReason
              ? `Refund: ${t.refundReason}`
              : `Refund for ${t.eventId?.eventTitle || t.courseId?.courseTitle || "Booking"}`,
            userId: t.userId, // Customer
            organizer: orgUser, // Organizer
            totalAmount: t.refundAmount || t.totalAmount || 0,
            organizerEarning: -(t.organizerEarning || 0),
            commissionAmount: 0,
            refundAmount: t.refundAmount || t.totalAmount || 0,
            refundReason: t.refundReason || "Cancelled / Refunded",
            status: "REFUNDED",
            paymentMethod: t.paymentMethod || "QPAY",
            createdAt: t.refundedAt || t.updatedAt || t.createdAt,
          });
        }
      } else {
        if (!type || type === "ALL" || type === "PURCHASE") {
          allItems.push({
            _id: t._id,
            bookingId: t.bookingId || `BK-${String(t._id).slice(-6).toUpperCase()}`,
            displayId,
            type: "PURCHASE",
            typeLabel: "User Purchase",
            flow: "INFLOW",
            bookingType: t.bookingType || "EVENT",
            itemTitle:
              t.eventId?.eventTitle ||
              t.courseId?.courseTitle ||
              (t.bookingType === "PROMOTION" ? "Promotion Package" : "Event/Course Booking"),
            description: `${t.bookingType || "Event"} Ticket Purchase`,
            userId: t.userId, // Customer
            organizer: orgUser, // Organizer
            totalAmount: t.totalAmount || 0,
            organizerEarning: t.organizerEarning || 0,
            commissionAmount: t.commissionAmount || 0,
            status: t.status || "PAID",
            paymentMethod: t.paymentMethod || "QPAY",
            createdAt: t.createdAt,
          });
        }
      }
    }

    // 2. Map Wallet Deposits (Organizer Wallet Earnings)
    for (const w of wallets) {
      if (!type || type === "ALL" || type === "WALLET_DEPOSIT") {
        allItems.push({
          _id: w._id,
          bookingId: (w.transactionId && !/^[0-9a-fA-F]{24}$/.test(String(w.transactionId)))
            ? String(w.transactionId)
            : `W-${String(w._id).slice(-6).toUpperCase()}`,
          displayId: `#W-${String(w._id).slice(-6).toUpperCase()}`,
          type: "WALLET_DEPOSIT",
          typeLabel: "Organizer Deposit",
          flow: "WALLET_CREDIT",
          bookingType: "WALLET",
          itemTitle: w.description || (w.type === "TICKET_SALE" ? "Ticket Sale Earning" : "Course Sale Earning"),
          description: w.description || "Wallet deposit from sale",
          userId: null,
          organizer: w.userId, // Organizer
          totalAmount: w.amount || 0,
          organizerEarning: w.amount || 0,
          commissionAmount: 0,
          balanceAfter: w.balanceAfter,
          status: "PAID",
          paymentMethod: "WALLET",
          createdAt: w.createdAt,
        });
      }
    }

    // 3. Map Withdrawals (Organizer Payouts)
    for (const p of payouts) {
      if (!type || type === "ALL" || type === "WITHDRAWAL") {
        allItems.push({
          _id: p._id,
          bookingId: p.paymentReference || `PO-${String(p._id).slice(-6)}`,
          displayId: `#PO-${String(p._id).slice(-6).toUpperCase()}`,
          type: "WITHDRAWAL",
          typeLabel: "Organizer Withdrawal",
          flow: "OUTFLOW",
          bookingType: "PAYOUT",
          itemTitle: p.paymentReference ? `Payout: ${p.paymentReference}` : "Organizer Withdrawal",
          description: p.adminNote || (p.paymentReference ? `Ref: ${p.paymentReference}` : "Withdrawal to bank account"),
          userId: null,
          organizer: p.organizerId, // Organizer
          bankDetails: p.bankDetails || p.organizerId?.bankDetails || null,
          totalAmount: p.amount || 0,
          organizerEarning: -(p.amount || 0),
          commissionAmount: 0,
          status: p.status || "PENDING",
          paymentMethod: "BANK_TRANSFER",
          paymentReference: p.paymentReference,
          adminNote: p.adminNote,
          createdAt: p.createdAt,
          paidAt: p.paidAt,
        });
      }
    }

    // Sort by createdAt descending
    allItems.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    // Filter by type
    if (type && type !== "ALL") {
      allItems = allItems.filter(i => i.type === type);
    }

    // Filter by status
    if (status && status !== "ALL") {
      const s = status.toUpperCase();
      allItems = allItems.filter(item => {
        if (s === "PAID") return item.status === "PAID" || item.status === "COMPLETED";
        if (s === "PENDING") return item.status === "PENDING";
        if (s === "REFUNDED") return item.status === "REFUNDED";
        if (s === "CANCELLED") return item.status === "CANCELLED" || item.status === "FAILED";
        return item.status === s;
      });
    }

    // Filter by payment method
    if (paymentMethod && paymentMethod !== "ALL") {
      allItems = allItems.filter(
        item => String(item.paymentMethod || "").toUpperCase() === paymentMethod.toUpperCase(),
      );
    }

    // Filter by Date Range
    if (startDate) {
      const sDate = new Date(startDate);
      allItems = allItems.filter(item => new Date(item.createdAt) >= sDate);
    }
    if (endDate) {
      const eDate = new Date(endDate);
      eDate.setHours(23, 59, 59, 999);
      allItems = allItems.filter(item => new Date(item.createdAt) <= eDate);
    }

    // Search filter
    if (search) {
      const rawQ = String(search).trim().toLowerCase();
      const cleanQ = rawQ.replace(/^#/, "").trim();

      allItems = allItems.filter(item => {
        const idStr = String(item._id || "").toLowerCase();
        const displayId = String(item.displayId || "").toLowerCase();
        const bookingId = String(item.bookingId || "").toLowerCase();
        const itemTitle = String(item.itemTitle || "").toLowerCase();
        const desc = String(item.description || "").toLowerCase();
        const payRef = String(item.paymentReference || "").toLowerCase();

        const custFirst = String(item.userId?.firstName || "").toLowerCase();
        const custLast = String(item.userId?.lastName || "").toLowerCase();
        const custFull = `${custFirst} ${custLast}`.trim();
        const custRev = `${custLast} ${custFirst}`.trim();
        const custEmail = String(item.userId?.email || "").toLowerCase();

        const orgFirst = String(item.organizer?.firstName || "").toLowerCase();
        const orgLast = String(item.organizer?.lastName || "").toLowerCase();
        const orgFull = `${orgFirst} ${orgLast}`.trim();
        const orgRev = `${orgLast} ${orgFirst}`.trim();
        const orgEmail = String(item.organizer?.email || "").toLowerCase();

        return (
          idStr.includes(rawQ) ||
          idStr.includes(cleanQ) ||
          displayId.includes(rawQ) ||
          displayId.includes(cleanQ) ||
          bookingId.includes(rawQ) ||
          bookingId.includes(cleanQ) ||
          payRef.includes(rawQ) ||
          payRef.includes(cleanQ) ||
          itemTitle.includes(rawQ) ||
          desc.includes(rawQ) ||
          custFirst.includes(rawQ) ||
          custLast.includes(rawQ) ||
          custFull.includes(rawQ) ||
          custRev.includes(rawQ) ||
          custEmail.includes(rawQ) ||
          orgFirst.includes(rawQ) ||
          orgLast.includes(rawQ) ||
          orgFull.includes(rawQ) ||
          orgRev.includes(rawQ) ||
          orgEmail.includes(rawQ)
        );
      });
    }

    const total = allItems.length;
    const skip = (Number(page) - 1) * Number(limit);
    const paginatedTransactions = allItems.slice(skip, skip + Number(limit));

    return apiSuccessRes(HTTP_STATUS.OK, res, constantsMessage.TRANSACTIONS_FETCHED, {
      transactions: paginatedTransactions,
      total,
      page: Number(page),
      limit: Number(limit),
      totalPages: Math.ceil(total / Number(limit)),
      counts,
    });
  } catch (error) {
    console.error("Error in getAllTransactions:", error);
    return apiErrorRes(HTTP_STATUS.SERVER_ERROR, res, error.message);
  }
};

// --- Routes Definitions ---

// Organizer Routes
router.get("/earnings", getOrganizerEarnings);
router.post("/bank-details", checkRole([roleId.ORGANIZER]), updateBankDetails); // Legacy (Changed from PUT to POST)
router.get("/bank-accounts", checkRole([roleId.ORGANIZER]), getOrganizerBankAccounts);
router.post("/bank-accounts", checkRole([roleId.ORGANIZER]), addBankAccount);
router.post("/bank-accounts/set-primary/:accountId", checkRole([roleId.ORGANIZER]), setPrimaryBankAccount); // Changed from PUT to POST
router.post("/bank-accounts/delete/:accountId", checkRole([roleId.ORGANIZER]), removeBankAccount); // Changed from DELETE to POST
router.post("/request-payout", checkRole([roleId.ORGANIZER]), requestPayout);

// Admin Routes
router.get(
  "/pending-payouts",
  checkRole([roleId.SUPER_ADMIN]),
  getPendingPayouts,
);
router.post("/mark-paid", checkRole([roleId.SUPER_ADMIN]), markPayoutAsPaid);
router.get("/finance-stats", checkRole([roleId.SUPER_ADMIN]), getFinanceStats);
router.get("/all-payouts", checkRole([roleId.SUPER_ADMIN]), getAllPayouts);
router.get(
  "/all-transactions",
  checkRole([roleId.SUPER_ADMIN]),
  getAllTransactions,
);
router.get("/admin-stats", checkRole([roleId.SUPER_ADMIN]), getAdminStats);

module.exports = router;
