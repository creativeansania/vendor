'use client';

import { Suspense } from 'react';
import { useParams } from 'next/navigation';
import { useOrderDetail } from '@/lib/hooks/useOrderDetail';
import OrderNavbar from '@/components/orders/OrderNavbar';
import OrderBanner from '@/components/orders/OrderBanner';
import OrderSpecCard from '@/components/orders/OrderSpecCard';
import TarifMakloonCard from '@/components/orders/TarifMakloonCard';
import OrderTabsNav from '@/components/orders/OrderTabsNav';
import FabricTab from '@/components/orders/tabs/FabricTab';
import AccessoryTab from '@/components/orders/tabs/AccessoryTab';
import SewingTab from '@/components/orders/tabs/SewingTab';
import BsklTab from '@/components/orders/tabs/BsklTab';
import QcTab from '@/components/orders/tabs/QcTab';
import TransferTab from '@/components/orders/tabs/TransferTab';
import SafetyConfirmationModal from '@/components/orders/SafetyConfirmationModal';

function OrderDetailContent() {
  const routeParams = useParams();
  const orderId = routeParams?.id;
  const detail = useOrderDetail(orderId);

  if (detail.loading || !detail.order) {
    return (
      <div style={{ padding: '80px 20px', textAlign: 'center' }}>
        <div className="spinner" style={{ margin: '0 auto 16px' }}></div>
        <p style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>Memuat data SPK...</p>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', width: '100%', overflowX: 'clip' }}>
      {/* Top Navbar */}
      <OrderNavbar
        order={detail.order}
        isBackorder={detail.isBackorder}
        actualCutting={detail.actualCutting}
        syncingOdoo={detail.syncingOdoo}
        loading={detail.loading}
        handleForceSyncOdoo={detail.handleForceSyncOdoo}
        handleShareToWa={detail.handleShareToWa}
        loadData={detail.loadData}
      />

      {/* Main Content Area */}
      <main className="main-content">
        {/* Alerts / Feedback Message, Outbox Sync Monitor, Master Admin Unlock Control & Backorder Banner */}
        <OrderBanner
          feedback={detail.feedback}
          outboxStatus={detail.order?.outbox_status}
          isAdmin={detail.isAdmin}
          retryingOutbox={detail.retryingOutbox}
          handleRetryOutbox={detail.handleRetryOutbox}
          isBackorder={detail.isBackorder}
          isMasterAdmin={detail.isMasterAdmin}
          isUnlockedByAdmin={detail.isUnlockedByAdmin}
          isCuttingLocked={detail.isCuttingLocked}
          isGradeALocked={detail.isGradeALocked}
          isGradeBLocked={detail.isGradeBLocked}
          isBsklLocked={detail.isBsklLocked}
          handleAdminToggleUnlock={detail.handleAdminToggleUnlock}
          saving={detail.saving}
        />

        {/* Master SPK Specification Card */}
        <OrderSpecCard
          order={detail.order}
          skuCode={detail.skuCode}
          cleanProductName={detail.cleanProductName}
          targetSpkQty={detail.targetSpkQty}
        />

        {/* Master Vendor & Admin: Biaya & Tarif Makloon Card */}
        <TarifMakloonCard
          order={detail.order}
          user={detail.user}
          syncingOdoo={detail.syncingOdoo}
          handleForceSyncOdoo={detail.handleForceSyncOdoo}
        />

        {/* Operational Segmented Tabs */}
        <OrderTabsNav
          activeTab={detail.activeTab}
          setActiveTab={detail.setActiveTab}
          isBackorder={detail.isBackorder}
          isAdmin={detail.isAdmin}
          fabricLinesCount={detail.fabricLines?.length || 0}
          accessoryLinesCount={detail.accessoryLines?.length || 0}
          transfersCount={detail.transfers?.length || 0}
        />

        {/* TAB 1: KAIN (BAHAN KAIN) - HANYA PADA NON-BACKORDER & -001 */}
        {!detail.isBackorder && (detail.activeTab === 'kain' || detail.activeTab === 'timbang') && (
          <FabricTab
            order={detail.order}
            targetSpkQty={detail.targetSpkQty}
            currentActualCutting={detail.currentActualCutting}
            selisihCutting={detail.selisihCutting}
            estimasiSpb={detail.estimasiSpb}
            actualCutting={detail.actualCutting}
            setActualCutting={detail.setActualCutting}
            handleFillCuttingWithTargetSpk={detail.handleFillCuttingWithTargetSpk}
            handleFillCuttingWithEstimasiSpb={detail.handleFillCuttingWithEstimasiSpb}
            canEditCutting={detail.canEditCutting}
            saving={detail.saving}
            fabricLines={detail.fabricLines}
            penerimaanQtys={detail.penerimaanQtys}
            rollWeights={detail.rollWeights}
            totalPhysicalFabric={detail.totalPhysicalFabric}
            handleFillAllFabricFromSj={detail.handleFillAllFabricFromSj}
            handleFillAllFabricFromPenerimaan={detail.handleFillAllFabricFromPenerimaan}
            handlePenerimaanChange={detail.handlePenerimaanChange}
            handleFillCuttingFromPenerimaan={detail.handleFillCuttingFromPenerimaan}
            handleWeightChange={detail.handleWeightChange}
            handleRequestSubmitCutting={detail.handleRequestSubmitCutting}
          />
        )}

        {/* TAB 2: AKSESORIS (BAHAN PELENGKAP) - HANYA PADA NON-BACKORDER */}
        {!detail.isBackorder && detail.activeTab === 'aksesoris' && (
          <AccessoryTab
            order={detail.order}
            canEditCutting={detail.canEditCutting}
            saving={detail.saving}
            accessoryLines={detail.accessoryLines}
            penerimaanQtys={detail.penerimaanQtys}
            rollWeights={detail.rollWeights}
            actualCutting={detail.actualCutting}
            totalPhysicalFabric={detail.totalPhysicalFabric}
            handleFillAllAccessoriesFromSj={detail.handleFillAllAccessoriesFromSj}
            handleFillAllAccessories={detail.handleFillAllAccessories}
            handlePenerimaanChange={detail.handlePenerimaanChange}
            handleFillCuttingFromPenerimaan={detail.handleFillCuttingFromPenerimaan}
            handleWeightChange={detail.handleWeightChange}
            handleRequestSubmitCutting={detail.handleRequestSubmitCutting}
          />
        )}

        {/* TAB: INPUT HASIL JAHIT (GRADE A & B) - TERSEDIA PADA REGULER & BACKORDER */}
        {(detail.activeTab === 'jahit' || detail.activeTab === 'hasil') && (
          <SewingTab
            order={detail.order}
            targetSpkQty={detail.targetSpkQty}
            currentActualCutting={detail.currentActualCutting}
            totalYieldPcs={detail.totalYieldPcs}
            gradeA={detail.gradeA}
            setGradeA={detail.setGradeA}
            gradeB={detail.gradeB}
            setGradeB={detail.setGradeB}
            noSuratJalanGradeA={detail.noSuratJalanGradeA}
            setNoSuratJalanGradeA={detail.setNoSuratJalanGradeA}
            noSuratJalanGradeB={detail.noSuratJalanGradeB}
            setNoSuratJalanGradeB={detail.setNoSuratJalanGradeB}
            sjImages={detail.sjImages}
            setSjImages={detail.setSjImages}
            setPresetGradeA={detail.setPresetGradeA}
            canEditGradeA={detail.canEditGradeA}
            canEditGradeB={detail.canEditGradeB}
            gradeBSubmitCount={detail.gradeBSubmitCount}
            saving={detail.saving}
            handleRequestSubmitGradeA={detail.handleRequestSubmitGradeA}
            handleRequestSubmitGradeB={detail.handleRequestSubmitGradeB}
          />
        )}

        {/* TAB 4: SISA POTONG KAIN (BSKL) - HANYA PADA NON-BACKORDER */}
        {!detail.isBackorder && detail.activeTab === 'bskl' && (
          <BsklTab
            order={detail.order}
            sisaPanjang={detail.sisaPanjang}
            setSisaPanjang={detail.setSisaPanjang}
            sisaSedang={detail.sisaSedang}
            setSisaSedang={detail.setSisaSedang}
            sisaPendek={detail.sisaPendek}
            setSisaPendek={detail.setSisaPendek}
            totalSisaKg={detail.totalSisaKg}
            noSuratJalanBskl={detail.noSuratJalanBskl}
            setNoSuratJalanBskl={detail.setNoSuratJalanBskl}
            canEditBskl={detail.canEditBskl}
            isBsklLocked={detail.isBsklLocked}
            saving={detail.saving}
            handleRequestSubmitBskl={detail.handleRequestSubmitBskl}
          />
        )}

        {/* TAB 5 (ADMIN ONLY): QUALITY CONTROL (QC) */}
        {detail.isAdmin && detail.activeTab === 'qc' && (
          <QcTab
            order={detail.order}
            targetSpkQty={detail.targetSpkQty}
            saving={detail.savingQc}
            onSaveQc={detail.handleSaveQc}
            user={detail.user}
          />
        )}

        {/* TAB DOKUMEN TRANSFER ODOO */}
        {detail.activeTab === 'transfer' && (
          <TransferTab
            order={detail.order}
            transfers={detail.transfers}
            filteredTransfers={detail.filteredTransfers}
            transferFilter={detail.transferFilter}
            setTransferFilter={detail.setTransferFilter}
            transferCounts={detail.transferCounts}
            copiedTransferId={detail.copiedTransferId}
            handleCopyTransferName={detail.handleCopyTransferName}
            handleForceSyncOdoo={detail.handleForceSyncOdoo}
            syncingOdoo={detail.syncingOdoo}
          />
        )}

      </main>

      {/* SAFETY CONFIRMATION & EXTREME DEVIATION MODAL */}
      <SafetyConfirmationModal
        safetyModal={detail.safetyModal}
        order={detail.order}
        saving={detail.saving}
        onClose={() => detail.setSafetyModal((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}

export default function OrderDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="card" style={{ textAlign: 'center', padding: '60px 20px', margin: '40px auto', maxWidth: '400px' }}>
          <div className="spinner" style={{ margin: '0 auto 16px' }}></div>
          <p style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>Memuat detail SPK...</p>
        </div>
      }
    >
      <OrderDetailContent />
    </Suspense>
  );
}
