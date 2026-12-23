import type { ReactNode } from 'react';
import LogoPunto360 from '../assets/imgs/LogoPunto360Full.svg';

interface AuthLayoutProps {
    subtitle?: string;
    children: ReactNode;
}

/** Fondo y logo compartidos por las pantallas públicas: login, registro, contraseña y verificación */
export default function AuthLayout({ subtitle, children }: AuthLayoutProps) {
    return (
        <div className="min-h-screen w-full flex items-center justify-center bg-gradient-to-br from-[#0b172d] via-[#0a2a66] to-[#0b172d] relative overflow-hidden">
            {/* Resplandores con los azules del logo */}
            <div className="absolute -top-32 -left-32 w-[28rem] h-[28rem] bg-[#0066ff] rounded-full blur-3xl opacity-30" />
            <div className="absolute -bottom-40 -right-32 w-[32rem] h-[32rem] bg-[#0099f5] rounded-full blur-3xl opacity-25" />

            <div className="w-full max-w-md p-8 relative z-10 flex flex-col items-center">
                <div className="mb-8 text-center text-white">
                    {/* Placa blanca: el texto del logo es azul marino y no se lee sobre el fondo oscuro */}
                    <h1 className="flex justify-center">
                        <span className="px-6 py-4 bg-white rounded-2xl shadow-xl">
                            <img src={LogoPunto360} alt="Punto 360" width={1986} height={477} className="w-64 h-auto" />
                        </span>
                    </h1>
                    {subtitle && <p className="mt-4 text-gray-300 font-light text-sm">{subtitle}</p>}
                </div>

                {children}
            </div>
        </div>
    );
}
