import { motion } from 'framer-motion';

export function Toast({ toast, onUndo }) {
  if (!toast) return null;
  return (
    <motion.div
      key={toast.id}
      className="toast"
      role="status"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
    >
      <span>{toast.message}</span>
      {toast.undo && (
        <button type="button" onClick={onUndo}>
          Undo
        </button>
      )}
    </motion.div>
  );
}
