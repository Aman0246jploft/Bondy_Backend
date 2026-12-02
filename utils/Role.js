const roleId = {
    SUPER_ADMIN: 1,
    ORGANIZER: 2,
    CUSTOMER: 3,
    GUEST: 4,
    STAFF: 5
}


const userRole = {
    1: "SUPER_ADMIN",
    2: "ORGANIZER",
    3: "CUSTOMER",
    4: "GUEST",
    5: "STAFF"
}

// Global Enums managed in one central place (Object format)
const refundPolicy = {
    NO_REFUND: "No Refund",
    ONE_DAY_BEFORE: "1 Day Before",
    SEVEN_DAYS_BEFORE: "7 Days Before"
}

const REFUND_POLICY_TRANSLATIONS = {
    Mongolian: {
        "No Refund": "Төлбөр буцаахгүй",
        "1 Day Before": "1 хоногийн өмнө",
        "7 Days Before": "7 хоногийн өмнө",
    },
    English: {
        "No Refund": "No Refund",
        "1 Day Before": "1 Day Before",
        "7 Days Before": "7 Days Before",
    },
};

const CANCELLATION_REASONS_TRANSLATIONS = {
    Mongolian: {
        "Schedule conflict": "Цагийн хуваарь давхацсан",
        "Event no longer relevant": "Арга хэмжээ хамааралгүй болсон",
        "Found a better alternative": "Илүү дээр сонголт олсон",
        "Booked by mistake": "Санамсаргүй захиалсан",
        "Financial reasons": "Санхүүгийн шалтгаан",
        "Other": "Бусад"
    }
};

const REFUND_POLICY_TO_ENGLISH = {
    "no refund": "No Refund",
    "1 day before": "1 Day Before",
    "7 days before": "7 Days Before",
    "төлбөр буцаахгүй": "No Refund",
    "буцаан олголтгүй": "No Refund",
    "1 хоногийн өмнө": "1 Day Before",
    "7 хоногийн өмнө": "7 Days Before",
    "буцаалтгүй": "No Refund",
    "буцаалт байхгүй": "No Refund",
    "буцаан олголт байхгүй": "No Refund",
    "1 өдрийн өмнө": "1 Day Before",
    "7 өдрийн өмнө": "7 Days Before",
    "flexible": "7 Days Before",
};

/**
 * Get all allowed refund policy string values (English + Mongolian + common aliases)
 * Useful for Joi validation schemas.
 */
const getAllAllowedRefundPolicies = () => {
    return [
        ...Object.values(refundPolicy),
        ...Object.values(REFUND_POLICY_TRANSLATIONS.Mongolian),
        "буцаан олголтгүй",
        "буцаалтгүй",
        "буцаалт байхгүй",
        "буцаан олголт байхгүй",
        "1 өдрийн өмнө",
        "7 өдрийн өмнө",
    ];
};

/**
 * Translates a given refund policy string to the specified language ("Mongolian" or "English")
 */
const translateRefundPolicy = (policy, language = "English") => {
    if (!policy) return policy;
    const normalized = REFUND_POLICY_TO_ENGLISH[policy.toString().trim().toLowerCase()] || policy;
    if (language === "Mongolian") {
        return REFUND_POLICY_TRANSLATIONS.Mongolian[normalized] || normalized;
    }
    return REFUND_POLICY_TRANSLATIONS.English[normalized] || normalized;
};

/**
 * Normalizes any valid English or Mongolian refund policy string back to the canonical English enum
 */
const normalizeRefundPolicyToEnglish = (policy) => {
    if (!policy) return null;
    const trimmed = policy.toString().trim();
    if (!trimmed) return null;
    return REFUND_POLICY_TO_ENGLISH[trimmed.toLowerCase()] || trimmed;
};

/**
 * Returns all refund policy options for a given language
 */
const getAllRefundPoliciesForLang = (language = "English") => {
    if (language === "Mongolian") {
        return Object.values(REFUND_POLICY_TRANSLATIONS.Mongolian);
    }
    return Object.values(REFUND_POLICY_TRANSLATIONS.English);
};

const visibility = {
    PUBLIC: "PUBLIC",
    PRIVATE: "PRIVATE"
}

const ageRestriction = {
    ALL: "ALL",
    EIGHTEEN_PLUS: "18+",
    TWENTY_ONE_PLUS: "21+"
}

const eventStatus = {
    UPCOMING: "Upcoming",
    LIVE: "Live",
    PAST: "Past",
    CANCELLED: "Cancelled"
}

const daysOfWeek = {
    MON: "Mon",
    TUE: "Tue",
    WED: "Wed",
    THU: "Thu",
    FRI: "Fri",
    SAT: "Sat",
    SUN: "Sun"
}

// Wallet Transaction Types & Translations
const walletTransactionType = {
    TICKET_SALE: "TICKET_SALE",
    COURSE_SALE: "COURSE_SALE",
    PURCHASE: "PURCHASE",
    PAYOUT_REQUEST: "PAYOUT_REQUEST",
    PAYOUT_REJECTED: "PAYOUT_REJECTED",
    REFUND: "REFUND",
    CANCELLATION_DEDUCTION: "CANCELLATION_DEDUCTION",
    ADJUSTMENT: "ADJUSTMENT",
    REFERRAL: "REFERRAL",
};

const WALLET_TYPE_TRANSLATIONS = {
    Mongolian: {
        "TICKET_SALE": "Тасалбарын борлуулалт",
        "COURSE_SALE": "Сургалтын борлуулалт",
        "PURCHASE": "Худалдан авалт",
        "PAYOUT_REQUEST": "Орлого авах хүсэлт",
        "PAYOUT_REJECTED": "Шилжүүлсэн орлогыг буцаасан",
        "REFUND": "Буцаалт",
        "CANCELLATION_DEDUCTION": "Цуцлалтын суутгал",
        "ADJUSTMENT": "Залруулга",
        "REFERRAL": "Урилгын урамшуулал",
        "Ticket Sale": "Тасалбарын борлуулалт",
        "Course Sale": "Сургалтын борлуулалт",
        "Purchase": "Худалдан авалт",
        "Payout Request": "Орлого авах хүсэлт",
        "Payout Refunded": "Шилжүүлсэн орлогыг буцаасан",
        "Payout Rejected": "Төлбөр буцаагдсан",
        "Refund": "Буцаалт",
        "Cancellation Deduction": "Цуцлалтын суутгал",
        "Adjustment": "Залруулга",
        "Referral": "Урилга",
        "Referral Reward": "Урилгын урамшуулал",
        "PROMOTION": "Сурталчилгаа",
        "Promotion": "Сурталчилгаа",
    },
    English: {
        "TICKET_SALE": "Ticket Sale",
        "COURSE_SALE": "Course Sale",
        "PURCHASE": "Purchase",
        "PAYOUT_REQUEST": "Payout Request",
        "PAYOUT_REJECTED": "Payout Refunded",
        "REFUND": "Refund",
        "CANCELLATION_DEDUCTION": "Cancellation Deduction",
        "ADJUSTMENT": "Adjustment",
        "REFERRAL": "Referral Reward",
        "PROMOTION": "Promotion",
        "Promotion": "Promotion",
        "Ticket Sale": "Ticket Sale",
        "Course Sale": "Course Sale",
        "Purchase": "Purchase",
        "Payout Request": "Payout Request",
        "Payout Refunded": "Payout Refunded",
        "Payout Rejected": "Payout Rejected",
        "Refund": "Refund",
        "Cancellation Deduction": "Cancellation Deduction",
        "Adjustment": "Adjustment",
        "Referral": "Referral Reward",
        "Referral Reward": "Referral Reward",
    },
};

/**
 * Translates a given wallet transaction type to the specified language ("Mongolian" or "English")
 */
const translateWalletType = (type, language = "English") => {
    if (!type) return type;
    const lang = (language && typeof language === "string" && (language.toLowerCase().includes("mongolian") || language.toLowerCase().startsWith("mn")))
        ? "Mongolian"
        : "English";
    const dict = WALLET_TYPE_TRANSLATIONS[lang] || WALLET_TYPE_TRANSLATIONS.English;
    return dict[type] || dict[type.toUpperCase()] || type;
};

/**
 * Translates a given wallet transaction description to the specified language ("Mongolian" or "English")
 */
const translateWalletDescription = (description, language = "English") => {
    if (!description || typeof description !== "string") return description;
    const lang = (language && typeof language === "string" && (language.toLowerCase().includes("mongolian") || language.toLowerCase().startsWith("mn")))
        ? "Mongolian"
        : "English";

    if (lang === "Mongolian") {
        let desc = description;
        if (desc === "1st Successful Referral Reward - 10% Off") return "1 дэх амжилттай урилгын шагнал - 10% хөнгөлөлт";
        if (desc === "5th Successful Referral Reward - 25,000 MNT Off") return "5 дахь амжилттай урилгын шагнал - 25,000₮ хөнгөлөлт";
        if (desc === "Booking cancelled") return "Захиалга цуцлагдсан";
        if (desc === "No reason provided") return "Шалтгаан тодорхойгүй";
        if (desc === "No notes") return "Тэмдэглэлгүй";
        if (desc === "Unknown Event") return "Үл мэдэгдэх арга хэмжээ";
        if (desc === "Unknown Course") return "Тодорхойгүй сургалт";

        if (desc.startsWith("Ticket Sale: ")) {
            return "Тасалбарын борлуулалт: " + desc.slice(13);
        }
        if (desc.startsWith("Course Sale: ")) {
            return "Сургалтын борлуулалт: " + desc.slice(13);
        }
        if (desc.startsWith("Event: ")) {
            const rest = desc.slice(7);
            return "Арга хэмжээ: " + (rest === "Unknown Event" ? "Үл мэдэгдэх арга хэмжээ" : rest);
        }
        if (desc.startsWith("Course: ")) {
            const rest = desc.slice(8);
            return "Сургалт: " + (rest === "Unknown Course" ? "Тодорхойгүй сургалт" : rest);
        }
        if (desc.startsWith("Payout Request of ")) {
            return "Орлого авах хүсэлт: ₮" + desc.slice(18);
        }
        if (desc.startsWith("Payout request of ")) {
            return "Орлого авах хүсэлт: ₮" + desc.slice(18);
        }
        if (desc.startsWith("Payout Request: ")) {
            return "Орлого авах хүсэлт: " + desc.slice(16);
        }
        if (desc.startsWith("Payout rejected: ")) {
            const rest = desc.slice(17);
            return "Төлбөр татгалзагдсан: " + (rest === "No reason provided" ? "Шалтгаан тодорхойгүй" : rest);
        }
        if (desc.startsWith("Payout Rejected: ")) {
            const rest = desc.slice(17);
            return "Төлбөр татгалзагдсан: " + (rest === "No reason provided" ? "Шалтгаан тодорхойгүй" : rest);
        }
        if (desc.startsWith("Admin manual payout: ")) {
            const rest = desc.slice(21);
            return "Админы гараар хийсэн төлбөр: " + (rest === "No notes" ? "Тэмдэглэлгүй" : rest);
        }
        if (desc.startsWith("Cancellation Deduction: ")) {
            const rest = desc.slice(24);
            return "Цуцлалтын суутгал: " + (rest === "Booking cancelled" ? "Захиалга цуцлагдсан" : rest);
        }
        if (desc.startsWith("Referral Reward: ")) {
            return "Урилгын урамшуулал: " + desc.slice(17);
        }
        if (desc === "Referral Reward") {
            return "Урилгын урамшуулал";
        }
        if (desc === "Referral") {
            return "Урилга";
        }
        return desc;
    } else {
        let desc = description;
        if (desc.startsWith("Тасалбарын борлуулалт: ")) {
            return "Ticket Sale: " + desc.slice(23);
        }
        if (desc.startsWith("Тасалбар борлуулалт: ")) {
            return "Ticket Sale: " + desc.slice(21);
        }
        if (desc.startsWith("Сургалтын борлуулалт: ")) {
            return "Course Sale: " + desc.slice(22);
        }
        if (desc.startsWith("Сургалт борлуулалт: ")) {
            return "Course Sale: " + desc.slice(20);
        }
        if (desc.startsWith("Арга хэмжээ: ")) {
            const rest = desc.slice(13);
            return "Event: " + (rest === "Үл мэдэгдэх арга хэмжээ" || rest === "Тодорхойгүй арга хэмжээ" ? "Unknown Event" : rest);
        }
        if (desc.startsWith("Сургалт: ")) {
            const rest = desc.slice(9);
            return "Course: " + (rest === "Тодорхойгүй сургалт" ? "Unknown Course" : rest);
        }
        if (desc.startsWith("Орлого авах хүсэлт: ₮")) {
            return "Payout Request of " + desc.slice(21);
        }
        if (desc.startsWith("Орлого авах хүсэлт: ")) {
            return "Payout Request: " + desc.slice(20);
        }
        if (desc.startsWith("Төлбөрийн хүсэлт: ₮")) {
            return "Payout Request of " + desc.slice(19);
        }
        if (desc.startsWith("Төлбөрийн хүсэлт: ")) {
            return "Payout Request: " + desc.slice(18);
        }
        if (desc.startsWith("Төлбөр татгалзагдсан: ")) {
            const rest = desc.slice(22);
            return "Payout rejected: " + (rest === "Шалтгаан тодорхойгүй" ? "No reason provided" : rest);
        }
        if (desc.startsWith("Админы гараар хийсэн төлбөр: ")) {
            const rest = desc.slice(29);
            return "Admin manual payout: " + (rest === "Тэмдэглэлгүй" ? "No notes" : rest);
        }
        if (desc.startsWith("Цуцлалтын суутгал: ")) {
            const rest = desc.slice(19);
            return "Cancellation Deduction: " + (rest === "Захиалга цуцлагдсан" ? "Booking cancelled" : rest);
        }
        if (desc.startsWith("Урилгын урамшуулал: ")) {
            return "Referral Reward: " + desc.slice(20);
        }
        if (desc.startsWith("Урилгын шагнал: ")) {
            return "Referral Reward: " + desc.slice(16);
        }
        if (desc === "Урилгын урамшуулал" || desc === "Урилгын шагнал") {
            return "Referral Reward";
        }
        if (desc === "Урилга") {
            return "Referral";
        }
        return desc;
    }
};

module.exports = {
    roleId,
    userRole,
    refundPolicy,
    REFUND_POLICY_TRANSLATIONS,
    REFUND_POLICY_TO_ENGLISH,
    CANCELLATION_REASONS_TRANSLATIONS,
    getAllAllowedRefundPolicies,
    translateRefundPolicy,
    normalizeRefundPolicyToEnglish,
    getAllRefundPoliciesForLang,
    visibility,
    ageRestriction,
    eventStatus,
    daysOfWeek,
    walletTransactionType,
    WALLET_TYPE_TRANSLATIONS,
    translateWalletType,
    translateWalletDescription
}