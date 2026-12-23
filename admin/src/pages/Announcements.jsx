import { useState, useEffect, useCallback, useMemo } from "react";
import {
  Megaphone,
  Plus,
  Search,
  Eye,
  Pencil,
  Trash2,
  RefreshCw,
  Calendar,
  Users,
  CheckCircle2,
  Send,
  Copy,
  X,
  ChevronRight,
  Info,
  Crown,
  Sparkles,
  Power,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { getAdminApiBase, parseApiResponse, formatSafeDateTime } from "@/lib/api";

const API = import.meta.env.VITE_API_URL || "http://localhost:4000/api";

const EMPTY_FORM = {
  announcementType: "announcement",
  title: "",
  message: "",
  offerTitle: "",
  offerDescription: "",
  offerBadge: "PREMIUM OFFER",
  offerImage: "",
  originalPrice: "",
  offerPrice: "",
  discount: "",
  courseName: "",
  validFrom: "",
  validUntil: "",
  ctaText: "Subscribe Now",
  ctaLink: "Premium",
  popupEnabled: true,
  isActive: true,
};

export default function AnnouncementsPage({ onSignOut }) {
  const [announcements, setAnnouncements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all"); // 'all' | 'announcement' | 'offer'
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Form state (used for Create & Edit)
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);

  // Modals for actions
  const [viewItem, setViewItem] = useState(null);
  const [deleteItem, setDeleteItem] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const isOffer = form.announcementType === "offer";

  // Fetch announcements & offers from the real backend (GET /api/notifications)
  const fetchAnnouncements = useCallback(async (isRefresh = false) => {
    const token = localStorage.getItem("abhyas_admin_token");
    if (!token) {
      setLoading(false);
      return;
    }

    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError("");

    try {
      const res = await fetch(API + "/notifications", {
        headers: { Authorization: "Bearer " + token },
      });

      const data = await parseApiResponse(res);
      if (!res.ok) {
        throw new Error(data.error || `Failed to load announcements (HTTP ${res.status})`);
      }

      setAnnouncements(Array.isArray(data) ? data : []);
      if (isRefresh) {
        toast.success("Announcements refreshed");
      }
    } catch (err) {
      setError(err.message || "Could not load announcements");
      toast.error(err.message || "Could not load announcements");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchAnnouncements();
    const handleUpdate = () => fetchAnnouncements();
    window.addEventListener("abhyas:notifications_updated", handleUpdate);
    return () => window.removeEventListener("abhyas:notifications_updated", handleUpdate);
  }, [fetchAnnouncements]);

  // Validate form
  const handleSubmitPrompt = (e) => {
    e.preventDefault();
    const effectiveTitle = isOffer ? (form.offerTitle.trim() || form.title.trim()) : form.title.trim();
    const effectiveMsg = isOffer ? (form.offerDescription.trim() || form.message.trim()) : form.message.trim();

    if (!effectiveTitle) {
      toast.error(isOffer ? "Offer title is required" : "Announcement title is required");
      return;
    }
    if (!effectiveMsg) {
      toast.error(isOffer ? "Offer description is required" : "Announcement message is required");
      return;
    }
    if (form.validFrom && form.validUntil && new Date(form.validUntil) < new Date(form.validFrom)) {
      toast.error("Valid Until date must be on or after Valid From date");
      return;
    }

    if (editingId) {
      handleSaveAnnouncement();
    } else {
      setConfirmSendOpen(true);
    }
  };

  const handleSaveAnnouncement = async () => {
    const token = localStorage.getItem("abhyas_admin_token");
    if (!token) {
      toast.error("Admin authentication required");
      return;
    }

    setIsSubmitting(true);
    const effectiveTitle = isOffer ? (form.offerTitle.trim() || form.title.trim()) : form.title.trim();
    const effectiveMsg = isOffer ? (form.offerDescription.trim() || form.message.trim()) : form.message.trim();

    const payload = {
      announcementType: form.announcementType,
      title: effectiveTitle,
      message: effectiveMsg,
      isActive: Boolean(form.isActive),
      ...(isOffer
        ? {
          offerTitle: effectiveTitle,
          offerDescription: effectiveMsg,
          offerBadge: form.offerBadge.trim() || "PREMIUM OFFER",
          offerImage: form.offerImage.trim(),
          originalPrice: form.originalPrice !== "" ? Number(form.originalPrice) : null,
          offerPrice: form.offerPrice !== "" ? Number(form.offerPrice) : null,
          discount: form.discount.trim(),
          courseName: form.courseName.trim(),
          validFrom: form.validFrom,
          validUntil: form.validUntil,
          ctaText: form.ctaText.trim() || "Subscribe Now",
          ctaLink: form.ctaLink.trim() || "Premium",
          popupEnabled: Boolean(form.popupEnabled),
        }
        : {
          popupEnabled: false,
        }),
    };

    try {
      const url = editingId ? `${API}/admin/notifications/${editingId}` : `${API}/admin/notifications`;
      const method = editingId ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify(payload),
      });

      const data = await parseApiResponse(res);
      if (!res.ok) {
        throw new Error(data.error || "Failed to save");
      }

      toast.success(
        editingId
          ? `${isOffer ? "Premium Offer" : "Announcement"} updated successfully!`
          : `${isOffer ? "Premium Offer" : "Announcement"} published successfully!`
      );
      setForm(EMPTY_FORM);
      setEditingId(null);
      setConfirmSendOpen(false);
      setShowCreateForm(false);

      window.dispatchEvent(new Event("abhyas:notifications_updated"));
      await fetchAnnouncements(false);
    } catch (err) {
      toast.error(err.message || "Failed to save");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Toggle Active / Inactive inline
  const handleToggleActive = async (item) => {
    const token = localStorage.getItem("abhyas_admin_token");
    if (!token) return;
    const nextActive = item.isActive === false;
    try {
      const res = await fetch(`${API}/admin/notifications/${item.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({ isActive: nextActive }),
      });
      if (!res.ok) throw new Error("Failed to update status");
      const updated = await res.json();
      setAnnouncements((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      toast.success(nextActive ? "Activated" : "Deactivated");
    } catch (err) {
      toast.error(err.message || "Failed to update status");
    }
  };

  // Action: Edit existing announcement or offer
  const handleEdit = (item) => {
    const itemIsOffer = item.announcementType === "offer";
    setEditingId(item.id);
    setForm({
      announcementType: itemIsOffer ? "offer" : "announcement",
      title: item.title || "",
      message: item.message || "",
      offerTitle: item.offerTitle || item.title || "",
      offerDescription: item.offerDescription || item.message || "",
      offerBadge: item.offerBadge || "PREMIUM OFFER",
      offerImage: item.offerImage || "",
      originalPrice: item.originalPrice != null ? String(item.originalPrice) : "",
      offerPrice: item.offerPrice != null ? String(item.offerPrice) : "",
      discount: item.discount || "",
      courseName: item.courseName || "",
      validFrom: item.validFrom || "",
      validUntil: item.validUntil || "",
      ctaText: item.ctaText || "Subscribe Now",
      ctaLink: item.ctaLink || "Premium",
      popupEnabled: Boolean(item.popupEnabled),
      isActive: item.isActive !== false,
    });
    setShowCreateForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Action: Resend / Duplicate announcement
  const handleResend = (item) => {
    const itemIsOffer = item.announcementType === "offer";
    setEditingId(null);
    setForm({
      announcementType: itemIsOffer ? "offer" : "announcement",
      title: item.title || "",
      message: item.message || "",
      offerTitle: item.offerTitle || item.title || "",
      offerDescription: item.offerDescription || item.message || "",
      offerBadge: item.offerBadge || "PREMIUM OFFER",
      offerImage: item.offerImage || "",
      originalPrice: item.originalPrice != null ? String(item.originalPrice) : "",
      offerPrice: item.offerPrice != null ? String(item.offerPrice) : "",
      discount: item.discount || "",
      courseName: item.courseName || "",
      validFrom: item.validFrom || "",
      validUntil: item.validUntil || "",
      ctaText: item.ctaText || "Subscribe Now",
      ctaLink: item.ctaLink || "Premium",
      popupEnabled: Boolean(item.popupEnabled),
      isActive: true,
    });
    setShowCreateForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
    toast.info("Copied to composer. Review and publish when ready.");
  };

  // Action: Delete announcement/offer
  const handleConfirmDelete = async () => {
    if (!deleteItem) return;
    setIsDeleting(true);
    const token = localStorage.getItem("abhyas_admin_token");

    try {
      const res = await fetch(`${API}/admin/notifications/${deleteItem.id}`, {
        method: "DELETE",
        headers: {
          Authorization: "Bearer " + token,
        },
      });
      const data = await parseApiResponse(res);
      if (!res.ok) {
        throw new Error(data?.error || data?.message || `HTTP ${res.status}`);
      }

      toast.success("Deleted successfully");
      setDeleteItem(null);
      window.dispatchEvent(new Event("abhyas:notifications_updated"));
      await fetchAnnouncements(false);
    } catch (err) {
      setDeleteItem(null);
      toast.error(err.message || "Failed to delete");
    } finally {
      setIsDeleting(false);
    }
  };

  // Filtered announcements
  const filteredAnnouncements = useMemo(() => {
    return announcements.filter((item) => {
      const itemIsOffer = item.announcementType === "offer";
      if (typeFilter === "offer" && !itemIsOffer) return false;
      if (typeFilter === "announcement" && itemIsOffer) return false;
      const q = searchQuery.toLowerCase().trim();
      if (!q) return true;
      return (
        item.title?.toLowerCase().includes(q) ||
        item.message?.toLowerCase().includes(q) ||
        item.offerTitle?.toLowerCase().includes(q) ||
        item.courseName?.toLowerCase().includes(q)
      );
    });
  }, [announcements, searchQuery, typeFilter]);

  // Derived real metrics
  const totalCount = announcements.length;
  const activeOffersCount = announcements.filter((a) => a.announcementType === "offer" && a.isActive !== false).length;
  const popupOffersCount = announcements.filter((a) => a.announcementType === "offer" && a.popupEnabled && a.isActive !== false).length;
  const totalReads = announcements.reduce((acc, curr) => acc + (curr.readBy?.length || 0), 0);

  return (
    <AppShell title="Announcements" onSignOut={onSignOut}>
      <div className="flex flex-col gap-6">
        {/* Top Bar & Actions */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1">
              <span>Management</span>
              <ChevronRight className="h-3 w-3" />
              <span className="font-semibold text-foreground">Announcements &amp; Offers</span>
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight">Announcements &amp; Offers</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              Broadcast platform announcements and manage Premium Offers shown to students after login.
            </p>
            {error && (
              <p className="mt-1.5 text-xs font-medium text-destructive">{error}</p>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => fetchAnnouncements(true)}
              disabled={refreshing || loading}
              className="h-9 gap-1.5 text-xs"
              title="Refresh Announcements"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
              Refresh
            </Button>

            <Button
              size="sm"
              onClick={() => {
                if (showCreateForm) {
                  setShowCreateForm(false);
                  setEditingId(null);
                  setForm(EMPTY_FORM);
                } else {
                  setEditingId(null);
                  setForm(EMPTY_FORM);
                  setShowCreateForm(true);
                }
              }}
              className="h-9 gap-1.5 text-xs font-semibold shadow-sm"
            >
              {showCreateForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              {showCreateForm ? "Close Composer" : "Create Announcement"}
            </Button>
          </div>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="card-surface p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Total Broadcasts</span>
              <div className="grid h-8 w-8 place-items-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
                <Megaphone className="h-4 w-4" />
              </div>
            </div>
            <p className="mt-3 text-2xl font-black">{totalCount}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Announcements &amp; offers</p>
          </div>

          <div className="card-surface p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Active Premium Offers</span>
              <div className="grid h-8 w-8 place-items-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
                <Crown className="h-4 w-4" />
              </div>
            </div>
            <p className="mt-3 text-2xl font-black">{activeOffersCount}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Currently active</p>
          </div>

          <div className="card-surface p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Popup Enabled</span>
              <div className="grid h-8 w-8 place-items-center rounded-lg bg-purple-50 text-purple-600 dark:bg-purple-950/60 dark:text-purple-400">
                <Sparkles className="h-4 w-4" />
              </div>
            </div>
            <p className="mt-3 text-2xl font-black">{popupOffersCount}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Shown after login</p>
          </div>

          <div className="card-surface p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Total Reads</span>
              <div className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
              </div>
            </div>
            <p className="mt-3 text-2xl font-black">{totalReads}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Student read confirmations</p>
          </div>
        </div>

        {/* Create / Edit Form */}
        {showCreateForm && (
          <section className="card-surface p-6 border-primary/20 shadow-sm animate-in fade-in-50 duration-200">
            <div className="flex items-center justify-between mb-4 pb-3 border-b">
              <div className="flex items-center gap-2">
                <div className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary">
                  {isOffer ? <Crown className="h-4 w-4" /> : <Megaphone className="h-4 w-4" />}
                </div>
                <div>
                  <h2 className="text-base font-bold">
                    {editingId
                      ? `Edit ${isOffer ? "Premium Offer" : "Announcement"}`
                      : `Create ${isOffer ? "Premium Offer" : "Announcement"}`}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {isOffer
                      ? "Configure a Premium Offer and optional post-login popup for students."
                      : "Compose a platform-wide announcement for student inboxes."}
                  </p>
                </div>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowCreateForm(false);
                  setEditingId(null);
                  setForm(EMPTY_FORM);
                }}
                className="h-8 w-8 p-0"
                title="Close"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <form onSubmit={handleSubmitPrompt} className="flex flex-col gap-4">
              {/* Type Selector + Active Switch */}
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-muted/30 p-3">
                <div className="flex items-center gap-3">
                  <Label className="text-xs font-semibold">Type:</Label>
                  <select
                    value={form.announcementType}
                    onChange={(e) => setForm({ ...form, announcementType: e.target.value })}
                    disabled={isSubmitting}
                    className="h-9 rounded-md border border-input bg-background px-3 text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <option value="announcement">Announcement</option>
                    <option value="offer">Premium Offer</option>
                  </select>
                </div>

                <div className="flex items-center gap-4">
                  {isOffer && (
                    <div className="flex items-center gap-2">
                      <Switch
                        id="popup-enabled"
                        checked={form.popupEnabled}
                        onCheckedChange={(v) => setForm({ ...form, popupEnabled: Boolean(v) })}
                      />
                      <Label htmlFor="popup-enabled" className="text-xs font-semibold cursor-pointer">
                        Popup Enabled
                      </Label>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <Switch
                      id="is-active"
                      checked={form.isActive}
                      onCheckedChange={(v) => setForm({ ...form, isActive: Boolean(v) })}
                    />
                    <Label htmlFor="is-active" className="text-xs font-semibold cursor-pointer">
                      {form.isActive ? "Active" : "Inactive"}
                    </Label>
                  </div>
                </div>
              </div>

              {!isOffer ? (
                <>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="sm:col-span-2 flex flex-col gap-1.5">
                      <Label htmlFor="title" className="text-xs font-semibold">
                        Announcement Title <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        id="title"
                        value={form.title}
                        onChange={(e) => setForm({ ...form, title: e.target.value })}
                        required
                        placeholder="e.g. UPSC Prelims Mock Exam Schedule"
                        className="text-sm"
                        disabled={isSubmitting}
                      />
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <Label className="text-xs font-semibold">Target Audience</Label>
                      <div className="flex h-10 items-center rounded-md border border-input bg-muted/40 px-3 text-xs font-medium text-foreground">
                        <Users className="h-3.5 w-3.5 mr-2 text-primary" /> All Registered Students
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="message" className="text-xs font-semibold">
                      Announcement Message <span className="text-destructive">*</span>
                    </Label>
                    <textarea
                      id="message"
                      rows={4}
                      value={form.message}
                      onChange={(e) => setForm({ ...form, message: e.target.value })}
                      required
                      placeholder="Write clear instructions, test guidelines, or revision reminders for aspirants..."
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={isSubmitting}
                    />
                  </div>
                </>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="offerTitle" className="text-xs font-semibold">
                        Offer Title <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        id="offerTitle"
                        value={form.offerTitle}
                        onChange={(e) => setForm({ ...form, offerTitle: e.target.value })}
                        placeholder="e.g. UPSC & MPSC Annual Premium Offer"
                        className="text-sm"
                        disabled={isSubmitting}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="courseName" className="text-xs font-semibold">
                        Course / Plan Name
                      </Label>
                      <Input
                        id="courseName"
                        value={form.courseName}
                        onChange={(e) => setForm({ ...form, courseName: e.target.value })}
                        placeholder="e.g. Premium Study Plan"
                        className="text-sm"
                        disabled={isSubmitting}
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="offerDescription" className="text-xs font-semibold">
                      Offer Description <span className="text-destructive">*</span>
                    </Label>
                    <textarea
                      id="offerDescription"
                      rows={3}
                      value={form.offerDescription}
                      onChange={(e) => setForm({ ...form, offerDescription: e.target.value })}
                      placeholder="Describe the benefits, discount details, and limited-time offer..."
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      disabled={isSubmitting}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="originalPrice" className="text-xs font-semibold">
                        Original Price (₹)
                      </Label>
                      <Input
                        id="originalPrice"
                        type="number"
                        min="0"
                        value={form.originalPrice}
                        onChange={(e) => setForm({ ...form, originalPrice: e.target.value })}
                        placeholder="e.g. 1999"
                        className="text-sm"
                        disabled={isSubmitting}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="offerPrice" className="text-xs font-semibold">
                        Offer Price (₹)
                      </Label>
                      <Input
                        id="offerPrice"
                        type="number"
                        min="0"
                        value={form.offerPrice}
                        onChange={(e) => setForm({ ...form, offerPrice: e.target.value })}
                        placeholder="e.g. 999"
                        className="text-sm"
                        disabled={isSubmitting}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="discount" className="text-xs font-semibold">
                        Discount
                      </Label>
                      <Input
                        id="discount"
                        value={form.discount}
                        onChange={(e) => setForm({ ...form, discount: e.target.value })}
                        placeholder="e.g. 50% OFF"
                        className="text-sm"
                        disabled={isSubmitting}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="validFrom" className="text-xs font-semibold">
                        Valid From
                      </Label>
                      <Input
                        id="validFrom"
                        type="date"
                        value={form.validFrom}
                        onChange={(e) => setForm({ ...form, validFrom: e.target.value })}
                        className="text-sm"
                        disabled={isSubmitting}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="validUntil" className="text-xs font-semibold">
                        Valid Until
                      </Label>
                      <Input
                        id="validUntil"
                        type="date"
                        value={form.validUntil}
                        onChange={(e) => setForm({ ...form, validUntil: e.target.value })}
                        className="text-sm"
                        disabled={isSubmitting}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="offerBadge" className="text-xs font-semibold">
                        Badge Label
                      </Label>
                      <Input
                        id="offerBadge"
                        value={form.offerBadge}
                        onChange={(e) => setForm({ ...form, offerBadge: e.target.value })}
                        placeholder="PREMIUM OFFER"
                        className="text-sm"
                        disabled={isSubmitting}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="ctaText" className="text-xs font-semibold">
                        CTA Button Text
                      </Label>
                      <Input
                        id="ctaText"
                        value={form.ctaText}
                        onChange={(e) => setForm({ ...form, ctaText: e.target.value })}
                        placeholder="Subscribe Now"
                        className="text-sm"
                        disabled={isSubmitting}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="ctaLink" className="text-xs font-semibold">
                        CTA Destination
                      </Label>
                      <Input
                        id="ctaLink"
                        value={form.ctaLink}
                        onChange={(e) => setForm({ ...form, ctaLink: e.target.value })}
                        placeholder="Premium"
                        className="text-sm"
                        disabled={isSubmitting}
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="offerImage" className="text-xs font-semibold">
                      Offer Banner Image URL (optional)
                    </Label>
                    <Input
                      id="offerImage"
                      value={form.offerImage}
                      onChange={(e) => setForm({ ...form, offerImage: e.target.value })}
                      placeholder="https://..."
                      className="text-sm"
                      disabled={isSubmitting}
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t">
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Info className="h-3.5 w-3.5 text-primary shrink-0" />
                  <span>
                    {isOffer
                      ? "Active offers with Popup Enabled appear automatically after student login."
                      : "Delivered in real time to the student mobile app."}
                  </span>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setForm(EMPTY_FORM);
                      setEditingId(null);
                      setShowCreateForm(false);
                    }}
                    disabled={isSubmitting}
                  >
                    Cancel
                  </Button>

                  <Button type="submit" size="sm" disabled={isSubmitting} className="gap-1.5 font-semibold">
                    <Send className="h-3.5 w-3.5" />
                    {isSubmitting ? "Saving..." : editingId ? "Save Changes" : isOffer ? "Publish Offer" : "Send Announcement"}
                  </Button>
                </div>
              </div>
            </form>
          </section>
        )}

        {/* History Table */}
        <section className="card-surface p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
            <div>
              <h2 className="text-lg font-bold">Announcement &amp; Offer History</h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Manage normal announcements and Premium Offers, toggle popup/active status, and inspect read receipts.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs font-semibold">
                {[
                  { id: "all", label: "All" },
                  { id: "announcement", label: "Announcements" },
                  { id: "offer", label: "Premium Offers" },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTypeFilter(t.id)}
                    className={cn(
                      "px-2.5 py-1 rounded-md transition-colors",
                      typeFilter === t.id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  type="search"
                  placeholder="Search by title, text, or course..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-8 h-9 text-xs"
                />
              </div>
            </div>
          </div>

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center text-muted-foreground gap-3">
              <RefreshCw className="h-6 w-6 animate-spin text-primary" />
              <p className="text-xs font-medium">Loading announcements &amp; offers…</p>
            </div>
          ) : filteredAnnouncements.length === 0 ? (
            <div className="py-12 text-center rounded-xl border border-dashed p-8">
              <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-muted/60 text-muted-foreground">
                <Megaphone className="h-6 w-6" />
              </div>
              <h3 className="mt-3 text-sm font-bold">
                {searchQuery || typeFilter !== "all" ? "No matching records" : "No announcements or offers yet"}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground max-w-sm mx-auto">
                {searchQuery || typeFilter !== "all"
                  ? "No records matched your active filter."
                  : "Create your first announcement or Premium Offer for students."}
              </p>
              {!showCreateForm && (
                <Button
                  size="sm"
                  onClick={() => setShowCreateForm(true)}
                  className="mt-4 gap-1.5 text-xs font-semibold"
                >
                  <Plus className="h-3.5 w-3.5" /> Create Announcement / Offer
                </Button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b text-[11px] font-semibold uppercase tracking-wider text-muted-foreground bg-muted/30">
                    <th className="py-3 px-4">Type &amp; Details</th>
                    <th className="py-3 px-4">Pricing / Validity</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Read By</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-sm">
                  {filteredAnnouncements.map((item) => {
                    const itemIsOffer = item.announcementType === "offer";
                    const isActive = item.isActive !== false;
                    const readCount = item.readBy?.length || 0;

                    return (
                      <tr key={item.id} className="hover:bg-muted/30 transition-colors group">
                        <td className="py-3.5 px-4 max-w-xs sm:max-w-md">
                          <div className="flex items-center gap-1.5 flex-wrap mb-1">
                            {itemIsOffer ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20 px-2 py-0.5 text-[10px] font-semibold">
                                <Crown className="h-2.5 w-2.5" /> Premium Offer
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/10 text-blue-700 dark:text-blue-400 border border-blue-500/20 px-2 py-0.5 text-[10px] font-semibold">
                                <Megaphone className="h-2.5 w-2.5" /> Announcement
                              </span>
                            )}
                            {itemIsOffer && item.popupEnabled && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/10 text-purple-700 dark:text-purple-400 border border-purple-500/20 px-2 py-0.5 text-[10px] font-semibold">
                                <Sparkles className="h-2.5 w-2.5" /> Popup
                              </span>
                            )}
                          </div>
                          <p className="font-bold text-sm text-foreground line-clamp-1">
                            {itemIsOffer ? item.offerTitle || item.title : item.title}
                          </p>
                          <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5">
                            {itemIsOffer ? item.offerDescription || item.message : item.message}
                          </p>
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap text-xs text-muted-foreground">
                          {itemIsOffer ? (
                            <div className="flex flex-col">
                              <span className="font-semibold text-foreground">
                                {item.offerPrice != null ? `₹${item.offerPrice}` : "—"}
                                {item.originalPrice != null && (
                                  <span className="ml-1.5 line-through text-muted-foreground font-normal">
                                    ₹{item.originalPrice}
                                  </span>
                                )}
                                {item.discount && (
                                  <span className="ml-1.5 text-emerald-600 font-bold">{item.discount}</span>
                                )}
                              </span>
                              <span className="text-[11px]">
                                {item.validFrom || item.validUntil
                                  ? `${item.validFrom || "Now"} → ${item.validUntil || "No expiry"}`
                                  : "Always valid"}
                              </span>
                            </div>
                          ) : (
                            <span>
                              {item.createdAt
                                ? new Date(item.createdAt).toLocaleDateString("en-GB", {
                                  day: "numeric",
                                  month: "short",
                                  year: "numeric",
                                })
                                : "—"}
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleToggleActive(item)}
                            title="Click to toggle Active / Inactive"
                            className={cn(
                              "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border transition-colors",
                              isActive
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-800"
                                : "bg-zinc-100 text-zinc-600 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700"
                            )}
                          >
                            <Power className="h-3 w-3" />
                            {isActive ? "Active" : "Inactive"}
                          </button>
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap text-xs font-medium">
                          <span className="rounded bg-muted px-2 py-0.5 text-[11px] text-muted-foreground font-mono">
                            {readCount} {readCount === 1 ? "student" : "students"}
                          </span>
                        </td>

                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => setViewItem(item)}
                              className="h-8 w-8 grid place-items-center rounded-lg border bg-card hover:bg-muted text-foreground transition-colors"
                              title="View Details"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => handleResend(item)}
                              className="h-8 w-8 grid place-items-center rounded-lg border bg-card hover:bg-muted text-foreground transition-colors"
                              title="Duplicate"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => handleEdit(item)}
                              className="h-8 w-8 grid place-items-center rounded-lg border bg-card hover:bg-muted text-foreground transition-colors"
                              title="Edit"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => setDeleteItem(item)}
                              className="h-8 w-8 grid place-items-center rounded-lg border bg-card hover:bg-destructive/10 text-destructive transition-colors"
                              title="Delete"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* DIALOG: Confirm Publish */}
      <AlertDialog open={confirmSendOpen} onOpenChange={setConfirmSendOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              {isOffer ? <Crown className="h-5 w-5 text-amber-500" /> : <Megaphone className="h-5 w-5 text-primary" />}
              {isOffer ? "Confirm Premium Offer" : "Confirm Announcement Broadcast"}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-2 pt-2 text-xs leading-relaxed text-muted-foreground">
                <p>
                  {isOffer
                    ? "You are about to publish this Premium Offer to students:"
                    : "You are about to broadcast this announcement to all registered students:"}
                </p>
                <div className="p-3 rounded-lg bg-muted/60 border text-foreground">
                  <p className="font-bold text-sm mb-1">
                    {isOffer ? form.offerTitle || form.title : form.title}
                  </p>
                  <p className="text-xs line-clamp-3 text-muted-foreground">
                    {isOffer ? form.offerDescription || form.message : form.message}
                  </p>
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isSubmitting}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleSaveAnnouncement} disabled={isSubmitting} className="font-semibold">
              {isSubmitting ? "Publishing..." : "Confirm & Publish"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* DIALOG: View Details */}
      <AlertDialog open={!!viewItem} onOpenChange={(open) => !open && setViewItem(null)}>
        <AlertDialogContent className="max-w-lg">
          <AlertDialogHeader>
            <div className="flex items-center gap-2">
              <div className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary">
                {viewItem?.announcementType === "offer" ? <Crown className="h-4 w-4" /> : <Megaphone className="h-4 w-4" />}
              </div>
              <AlertDialogTitle className="text-base font-bold">
                {viewItem?.announcementType === "offer" ? "Premium Offer Details" : "Announcement Details"}
              </AlertDialogTitle>
            </div>
            {viewItem && (
              <AlertDialogDescription asChild>
                <div className="flex flex-col gap-4 pt-3 text-xs text-foreground">
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Title</span>
                    <h3 className="text-base font-extrabold text-foreground mt-0.5">
                      {viewItem.announcementType === "offer" ? viewItem.offerTitle || viewItem.title : viewItem.title}
                    </h3>
                  </div>

                  {viewItem.announcementType === "offer" && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-700">
                          {viewItem.offerBadge || "PREMIUM OFFER"}
                        </span>
                        {viewItem.courseName && <span className="font-semibold">{viewItem.courseName}</span>}
                      </div>
                      <div className="flex items-baseline gap-2 pt-1">
                        {viewItem.offerPrice != null && <span className="text-lg font-extrabold">₹{viewItem.offerPrice}</span>}
                        {viewItem.originalPrice != null && (
                          <span className="line-through text-muted-foreground">₹{viewItem.originalPrice}</span>
                        )}
                        {viewItem.discount && <span className="font-bold text-emerald-600">{viewItem.discount}</span>}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        CTA: <strong>{viewItem.ctaText || "Subscribe Now"}</strong> → {viewItem.ctaLink || "Premium"} · Popup:{" "}
                        <strong>{viewItem.popupEnabled ? "Enabled" : "Disabled"}</strong>
                      </p>
                    </div>
                  )}

                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Description</span>
                    <div className="mt-1.5 p-3.5 rounded-xl border bg-muted/30 whitespace-pre-wrap text-sm leading-relaxed text-foreground max-h-48 overflow-y-auto">
                      {viewItem.announcementType === "offer" ? viewItem.offerDescription || viewItem.message : viewItem.message}
                    </div>
                  </div>
                </div>
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (viewItem) handleEdit(viewItem);
                setViewItem(null);
              }}
              className="gap-1.5 text-xs mr-auto"
            >
              <Pencil className="h-3.5 w-3.5" /> Edit
            </Button>
            <AlertDialogAction onClick={() => setViewItem(null)}>Close</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* DIALOG: Delete Confirmation */}
      <AlertDialog open={!!deleteItem} onOpenChange={(open) => !open && !isDeleting && setDeleteItem(null)}>
        <AlertDialogContent className="border-destructive/40">
          <AlertDialogHeader>
            <div className="flex items-center gap-2 text-destructive">
              <div className="grid h-8 w-8 place-items-center rounded-lg bg-destructive/10 text-destructive">
                <Trash2 className="h-4 w-4" />
              </div>
              <AlertDialogTitle className="text-base font-bold">Delete Record?</AlertDialogTitle>
            </div>
            {deleteItem && (
              <AlertDialogDescription asChild>
                <div className="flex flex-col gap-2 pt-2 text-xs leading-relaxed text-muted-foreground">
                  <p>Are you sure you want to permanently delete this record?</p>
                  <div className="p-3 rounded-lg bg-muted/60 border text-foreground">
                    <p className="font-bold text-sm text-foreground">{deleteItem.title}</p>
                    <p className="text-xs text-muted-foreground line-clamp-2 mt-0.5">{deleteItem.message}</p>
                  </div>
                </div>
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={isDeleting}
              onClick={(e) => {
                e.preventDefault();
                handleConfirmDelete();
              }}
            >
              {isDeleting ? "Deleting..." : "Confirm Delete"}
              {isDeleting ? "Deleting..." : "Confirm Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppShell>
  );
}
