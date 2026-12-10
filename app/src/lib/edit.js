import { createContext, useContext } from 'react';

// Whether the garage on screen is yours to change. It is, unless you opened
// someone's share link: then every control that writes is hidden.
export const EditContext = createContext(true);
export const useCanEdit = () => useContext(EditContext);
