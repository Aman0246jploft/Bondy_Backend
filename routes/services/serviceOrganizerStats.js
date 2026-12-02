const {
  Transaction,
  User,
  WalletHistory,
  Payout,
  Event,
  Course,
} = require("../../db");
const { roleId } = require("../../utils/Role");
const { SUCCESS, SERVER_ERROR, DATA_NULL } = require("../../utils/constants");
const { resultDb } = require("../../utils/globalFunction");
const mongoose = require("mongoose");

/**
 * Utility to round number to 2 decimal places
 */
const roundToTwo = (num) => {
  return Math.round((num + Number.EPSILON) * 100) / 100;
};

/**
 * Get all transactions for a specific organizer with filters
 */
const getOrganizerTransactions = async (organizerId, filters = {}) => {
  try {
    const organizerObjectId = new mongoose.Types.ObjectId(organizerId);
    const pageNum = parseInt(filters.page) || 1;
    const limitNum = parseInt(filters.limit) || 10;
    const { status, bookingType, startDate, endDate } = filters;
    const skip = (pageNum - 1) * limitNum;

    // Build match conditions
    const matchConditions = {};

    if (status && status !== "all") {
      matchConditions.status = status;
    } else if (!status) {
      matchConditions.status = { $in: ["PAID", "COMPLETED", "CONFIRMED"] };
    }

    if (bookingType) {
      matchConditions.bookingType = bookingType;
    }

    if (startDate || endDate) {
      matchConditions.createdAt = {};
      if (startDate) {
        matchConditions.createdAt.$gte = new Date(startDate);
      }
      if (endDate) {
        matchConditions.createdAt.$lte = new Date(endDate);
      }
    }
    // Aggregation pipeline
    const pipeline = [
      {
        $lookup: {
          from: "events",
          localField: "eventId",
          foreignField: "_id",
          as: "eventInfo",
        },
      },
      {
        $lookup: {
          from: "courses",
          localField: "courseId",
          foreignField: "_id",
          as: "courseInfo",
        },
      },
      {
        $match: {
          ...matchConditions,
          $or: [
            { "eventInfo.createdBy": organizerObjectId },
            { "courseInfo.createdBy": organizerObjectId },
            { organizerId: organizerObjectId },
          ],
        },
      },
      {
        $lookup: {
          from: "User",
          localField: "userId",
          foreignField: "_id",
          as: "customerInfo",
        },
      },
      {
        $unwind: {
          path: "$customerInfo",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $addFields: {
          eventInfo: { $arrayElemAt: ["$eventInfo", 0] },
          courseInfo: { $arrayElemAt: ["$courseInfo", 0] },
        },
      },
      {
        $project: {
          bookingId: 1,
          bookingType: 1,
          itemName: {
            $cond: {
              if: { $eq: ["$bookingType", "EVENT"] },
              then: "$eventInfo.eventTitle",
              else: "$courseInfo.courseTitle",
            },
          },
          customerId: { $ifNull: ["$customerInfo._id", "$userId"] },
          customerName: {
            $concat: [
              { $ifNull: ["$customerInfo.firstName", ""] },
              " ",
              { $ifNull: ["$customerInfo.lastName", ""] },
            ],
          },
          customerEmail: "$customerInfo.email",
          customerAvatar: "$customerInfo.profileImage",
          customerPhone: {
            $ifNull: ["$customerInfo.contactNumber", "$customerInfo.phone"],
          },
          ticketName: 1,
          unit: {
            $ifNull: ["$ticketName", { $ifNull: ["$passType", "$batchId"] }],
          },
          qty: 1,
          basePrice: 1,
          taxAmount: 1,
          discountAmount: 1,
          totalAmount: 1,
          commissionAmount: 1,
          organizerEarning: 1,
          status: 1,
          createdAt: 1,
          discountCode: 1,
        },
      },
      { $sort: { createdAt: -1 } },
    ];

    // Get total count
    const countPipeline = [...pipeline, { $count: "total" }];
    const countResult = await Transaction.aggregate(countPipeline);
    const total = countResult.length > 0 ? countResult[0].total : 0;

    // Get paginated data
    const dataPipeline = [...pipeline, { $skip: skip }, { $limit: limitNum }];
    const transactions = await Transaction.aggregate(dataPipeline);

    // Calculate total admin commission from filtered results
    const commissionPipeline = [
      ...pipeline,
      {
        $group: {
          _id: null,
          totalCommission: { $sum: "$commissionAmount" },
          totalRevenue: { $sum: "$totalAmount" },
          totalOrganizerEarning: { $sum: "$organizerEarning" },
        },
      },
    ];
    const commissionResult = await Transaction.aggregate(commissionPipeline);
    const totals =
      commissionResult.length > 0
        ? commissionResult[0]
        : {
          totalCommission: 0,
          totalRevenue: 0,
          totalOrganizerEarning: 0,
        };

    return resultDb(SUCCESS, {
      transactions,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
      },
      totals: {
        totalCommission: totals.totalCommission || 0,
        totalRevenue: totals.totalRevenue || 0,
        totalOrganizerEarning: totals.totalOrganizerEarning || 0,
      },
    });
  } catch (error) {
    console.error("Error in getOrganizerTransactions service:", error);
    return resultDb(SERVER_ERROR, DATA_NULL);
  }
};

/**
 * Get wallet history for a specific organizer with filters
 */
const getOrganizerWalletHistory = async (organizerId, filters = {}) => {
  try {
    const organizerObjectId = new mongoose.Types.ObjectId(organizerId);
    const { page = 1, limit = 10, type, startDate, endDate } = filters;
    const skip = (page - 1) * limit;

    // Build match conditions
    const matchConditions = {
      userId: organizerObjectId,
    };

    if (type) {
      matchConditions.type = type;
    }

    if (startDate || endDate) {
      matchConditions.createdAt = {};
      if (startDate) {
        matchConditions.createdAt.$gte = new Date(startDate);
      }
      if (endDate) {
        matchConditions.createdAt.$lte = new Date(endDate);
      }
    }

    // Get total count
    const total = await WalletHistory.countDocuments(matchConditions);

    // Get paginated data
    const walletHistory = await WalletHistory.find(matchConditions)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("transactionId", "bookingId bookingType")
      .populate("payoutId", "amount status")
      .lean();

    // Get current wallet balance from User
    const user = await User.findById(organizerId).select(
      "payoutBalance totalEarnings",
    );

    return resultDb(SUCCESS, {
      walletHistory,
      pagination: {
        total,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(total / limit),
      },
      currentBalance: user?.payoutBalance || 0,
      totalEarnings: user?.totalEarnings || 0,
    });
  } catch (error) {
    console.error("Error in getOrganizerWalletHistory service:", error);
    return resultDb(SERVER_ERROR, DATA_NULL);
  }
};

/**
 * Get payout requests for a specific organizer with filters
 */
const getOrganizerPayouts = async (organizerId, filters = {}) => {
  try {
    const organizerObjectId = new mongoose.Types.ObjectId(organizerId);
    const { page = 1, limit = 10, status } = filters;
    const skip = (page - 1) * limit;

    // Build match conditions
    const matchConditions = {
      organizerId: organizerObjectId,
    };

    if (status) {
      matchConditions.status = status;
    }

    // Get total count
    const total = await Payout.countDocuments(matchConditions);

    // Get paginated data
    const payouts = await Payout.find(matchConditions)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("transactionIds", "bookingId totalAmount")
      .lean();

    return resultDb(SUCCESS, {
      payouts,
      pagination: {
        total,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Error in getOrganizerPayouts service:", error);
    return resultDb(SERVER_ERROR, DATA_NULL);
  }
};

/**
 * Get summary statistics for a specific organizer
 */
const getOrganizerStatsSummary = async (organizerId) => {
  try {
    const organizerObjectId = new mongoose.Types.ObjectId(organizerId);

    // Get user wallet info
    const user = await User.findById(organizerId).select(
      "payoutBalance totalEarnings",
    );
    if (!user) {
      return resultDb(SERVER_ERROR, "Organizer not found");
    }

    // Get event stats
    const eventStats = await Event.aggregate([
      { $match: { createdBy: organizerObjectId } },
      {
        $group: {
          _id: null,
          totalEvents: { $sum: 1 },
          upcomingEvents: {
            $sum: { $cond: [{ $eq: ["$status", "Upcoming"] }, 1, 0] },
          },
          liveEvents: { $sum: { $cond: [{ $eq: ["$status", "Live"] }, 1, 0] } },
          pastEvents: { $sum: { $cond: [{ $in: ["$status", ["Past", "Cancelled"]] }, 1, 0] } },
        },
      },
    ]);

    // Get course stats
    const courseStats = await Course.aggregate([
      { $match: { createdBy: organizerObjectId } },
      {
        $group: {
          _id: null,
          totalCourses: { $sum: 1 },
          pastCourses: { $sum: { $cond: [{ $in: ["$status", ["Past", "Cancelled"]] }, 1, 0] } },
        },
      },
    ]);

    // Get transaction stats
    const transactionStats = await Transaction.aggregate([
      {
        $lookup: {
          from: "events",
          localField: "eventId",
          foreignField: "_id",
          as: "eventInfo",
        },
      },
      {
        $lookup: {
          from: "courses",
          localField: "courseId",
          foreignField: "_id",
          as: "courseInfo",
        },
      },
      {
        $match: {
          status: "PAID",
          $or: [
            { "eventInfo.createdBy": organizerObjectId },
            { "courseInfo.createdBy": organizerObjectId },
          ],
        },
      },
      {
        $group: {
          _id: null,
          totalBookings: { $sum: 1 },
          totalRevenue: { $sum: "$totalAmount" },
          totalCommission: { $sum: "$commissionAmount" },
          totalOrganizerEarning: { $sum: "$organizerEarning" },
          totalTicketsSold: { $sum: "$qty" },
        },
      },
    ]);

    const summary = {
      wallet: {
        currentBalance: user.payoutBalance || 0,
        totalEarnings: user.totalEarnings || 0,
      },
      events: eventStats[0] || {
        totalEvents: 0,
        upcomingEvents: 0,
        liveEvents: 0,
        pastEvents: 0,
      },
      courses: courseStats[0] || { totalCourses: 0 },
      transactions: transactionStats[0] || {
        totalBookings: 0,
        totalRevenue: 0,
        totalCommission: 0,
        totalOrganizerEarning: 0,
        totalTicketsSold: 0,
      },
    };

    return resultDb(SUCCESS, summary);
  } catch (error) {
    console.error("Error in getOrganizerStatsSummary service:", error);
    return resultDb(SERVER_ERROR, DATA_NULL);
  }
};

const { syncEventStatuses } = require("../../cron/eventStatus.cron");
const { syncCourseStatuses } = require("../../cron/courseStatus.cron");

/**
 * Get dashboard data for a specific organizer
 */
const getOrganizerDashboardData = async (organizerId) => {
  try {
    const organizerObjectId = new mongoose.Types.ObjectId(organizerId);

    // Ensure all organizer events and courses have up-to-date status (Upcoming -> Live -> Past)
    await Promise.allSettled([
      syncEventStatuses({ createdBy: organizerObjectId }),
      syncCourseStatuses({ createdBy: organizerObjectId }),
    ]);

    // 1. Event Statistics (Draft, Pending, Live, Completed, Attendees)
    const eventStatsResult = await Event.aggregate([
      { $match: { createdBy: organizerObjectId } },
      {
        $group: {
          _id: null,
          totalDraftEvents: {
            $sum: { $cond: [{ $eq: ["$isDraft", true] }, 1, 0] },
          },
          totalPendingEvents: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$isDraft", false] },
                    { $eq: ["$status", "Upcoming"] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          totalLiveEvents: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$isDraft", false] },
                    { $eq: ["$status", "Live"] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          totalCompletedEvents: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$isDraft", false] },
                    { $in: ["$status", ["Past", "Cancelled"]] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          totalAttendees: { $sum: { $ifNull: ["$totalAttendees", 0] } },
        },
      },
    ]);

    const eventStats = eventStatsResult[0] || {
      totalDraftEvents: 0,
      totalPendingEvents: 0,
      totalLiveEvents: 0,
      totalCompletedEvents: 0,
      totalAttendees: 0,
    };

    // 2. Transaction Statistics (Tickets Sold, Net Revenue)
    const transactionStatsResult = await Transaction.aggregate([
      {
        $lookup: {
          from: "events",
          localField: "eventId",
          foreignField: "_id",
          as: "eventInfo",
        },
      },
      {
        $lookup: {
          from: "courses",
          localField: "courseId",
          foreignField: "_id",
          as: "courseInfo",
        },
      },
      {
        $match: {
          status: "PAID",
          $or: [
            { "eventInfo.createdBy": organizerObjectId },
            { "courseInfo.createdBy": organizerObjectId },
          ],
        },
      },
      {
        $group: {
          _id: null,
          totalTicketsSold: { $sum: "$qty" },
          netRevenue: { $sum: "$organizerEarning" },
        },
      },
    ]);

    const transactionStats = transactionStatsResult[0] || {
      totalTicketsSold: 0,
      netRevenue: 0,
    };

    // 3. Course Statistics
    const courseStatsResult = await Course.aggregate([
      { $match: { createdBy: organizerObjectId } },
      {
        $group: {
          _id: null,
          totalCourses: { $sum: 1 },
          totalLiveCourses: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$isDraft", false] },
                    { $in: ["$status", ["Live", "Upcoming", "Active"]] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          totalDraftCourses: {
            $sum: { $cond: [{ $eq: ["$isDraft", true] }, 1, 0] },
          },
          totalCompletedCourses: {
            $sum: { $cond: [{ $in: ["$status", ["Past", "Cancelled"]] }, 1, 0] },
          },
        },
      },
    ]);

    const courseStats = courseStatsResult[0] || {
      totalCourses: 0,
      totalLiveCourses: 0,
      totalDraftCourses: 0,
      totalCompletedCourses: 0,
    };

    // 4. Recent Transactions (Latest 5 orders for events/courses)
    const recentTxResult = await getOrganizerTransactions(organizerId, { limit: 5 });
    let recentTransactions =
      recentTxResult.statusCode === SUCCESS && recentTxResult.data?.transactions
        ? recentTxResult.data.transactions
        : [];

    // Fallback: If no direct Transaction documents exist, populate from confirmed ticket/course sales in WalletHistory
    if (recentTransactions.length === 0) {
      const salesWallet = await WalletHistory.find({
        userId: organizerObjectId,
        type: { $in: ["TICKET_SALE", "COURSE_SALE"] },
      })
        .sort({ createdAt: -1 })
        .limit(5)
        .populate({
          path: "transactionId",
          populate: { path: "userId", select: "firstName lastName email profileImage contactNumber phone" },
        })
        .lean();

      if (salesWallet && salesWallet.length > 0) {
        recentTransactions = salesWallet.map((w) => {
          const tx = w.transactionId;
          const cust = tx?.userId;
          const cleanItem = w.description
            ? w.description.replace(/^(Ticket Sale:|Course Sale:)\s*/i, "")
            : (w.type === "COURSE_SALE" ? "Сургалт" : "Арга хэмжээ");
          const custName = cust
            ? `${cust.firstName || ""} ${cust.lastName || ""}`.trim()
            : "";

          return {
            _id: w._id,
            bookingId: tx?.bookingId || `BNDY-${String(w._id).slice(-6).toUpperCase()}`,
            bookingType: w.type === "COURSE_SALE" ? "COURSE" : "EVENT",
            itemName: cleanItem,
            customerId: cust?._id ? String(cust._id) : "",
            customerName: custName,
            customerEmail: cust?.email || "",
            customerAvatar: cust?.profileImage || "",
            customerPhone: cust?.contactNumber || cust?.phone || "",
            ticketName: tx?.ticketName || (w.type === "COURSE_SALE" ? "Сургалтын бүртгэл" : "Энгийн тасалбар"),
            unit: tx?.ticketName || (w.type === "COURSE_SALE" ? "Сургалтын бүртгэл" : "Энгийн тасалбар"),
            qty: tx?.qty || 1,
            basePrice: w.amount,
            totalAmount: w.amount,
            organizerEarning: w.amount,
            status: "CONFIRMED",
            createdAt: w.createdAt,
          };
        });
      }
    }

    return resultDb(SUCCESS, {
      totalDraftEvents: eventStats.totalDraftEvents,
      totalPendingEvents: eventStats.totalPendingEvents,
      totalLiveEvents: eventStats.totalLiveEvents,
      totalCompletedEvents: eventStats.totalCompletedEvents,
      totalTicketsSold: transactionStats.totalTicketsSold,
      netRevenue: roundToTwo(transactionStats.netRevenue),
      totalAttendees: eventStats.totalAttendees,
      totalCourses: courseStats.totalCourses,
      totalLiveCourses: courseStats.totalLiveCourses,
      totalDraftCourses: courseStats.totalDraftCourses,
      totalCompletedCourses: courseStats.totalCompletedCourses,
      recentTransactions,
    });
  } catch (error) {
    console.error("Error in getOrganizerDashboardData service:", error);
    return resultDb(SERVER_ERROR, DATA_NULL);
  }
};

module.exports = {
  getOrganizerTransactions,
  getOrganizerWalletHistory,
  getOrganizerPayouts,
  getOrganizerStatsSummary,
  getOrganizerDashboardData,
};
